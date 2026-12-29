/**
 * <BhZeitenView> — Zeiterfassung: Timer, Tagesliste, offene Zeiten.
 *
 * Three blocks, top to bottom, in the order they are used: the timer (start form or the running
 * clock with a stop button), what is still unbilled per project (each row offering "Rechnung
 * erstellen"), and the entries grouped by day.
 *
 * The elapsed clock ticks from a GLib timeout that only runs while a timer is actually running —
 * a permanently ticking source would keep the app awake for nothing.
 *
 * Entity-scoped, not year-scoped: "is a timer running" and "what is still unbilled" are not
 * questions about a tax year.
 */

import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../core/commands/catalog/run.ts';
import type { TimeViewModel } from '../../../core/presenters/zeiten.ts';
import { projectsForContact, projectTarget, timeProjectLabel } from '../../../core/projects/labels.ts';
import { buildTimeDays, type TimeDay } from '../../../core/time/days.ts';
import { formatDuration, formatHours, toHours } from '../../../core/time/duration.ts';
import type { TimeEntry } from '@steuererklaerung/store/model';
import { assignTimeProject, removeTimeEntry, startTracking, stopTracking } from '../data/time.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { reads } from '../read/index.ts';
import { _, _n, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { TOUCH_TARGET } from '../widgets/phone-rules.ts';
import { BhAmountRow } from './amount-row.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { BhOffeneZeitRow } from './offene-zeit-row.ts';
import { onGone, GroupRows, LoadToken, loadIntoStack } from './util.ts';
import { BhZeitProjektDialog } from './zeit-projekt-dialog.ts';
import { BhZeitRechnungDialog } from './zeit-rechnung-dialog.ts';
import { BhZeitRow } from './zeit-row.ts';
import Template from './zeiten-view.blp?template';

function dayText({ day, relative }: TimeDay): string {
    if (relative === 'today') return _('Today');
    if (relative === 'yesterday') return _('Yesterday');
    // The only date spelled with words. `undefined` takes the language of the system, so it reads
    // "Mi., 16. September" for a German.
    return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
        weekday: 'short',
        day: '2-digit',
        month: 'long',
        year: 'numeric',
    });
}

export class BhZeitenView extends Adw.Bin {
    declare private _breakpoint_bin: Adw.BreakpointBin;
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _timer_group: Adw.PreferencesGroup;
    declare private _elapsed_label: Gtk.Label;
    declare private _running_label: Gtk.Label;
    declare private _form_box: Adw.WrapBox;
    declare private _project_dropdown: Gtk.DropDown;
    declare private _project_entry: Gtk.Entry;
    declare private _description_entry: Gtk.Entry;
    declare private _start_button: Gtk.Button;
    declare private _stop_button: Gtk.Button;
    declare private _unbilled_group: Adw.PreferencesGroup;
    declare private _entries_group: Adw.PreferencesGroup;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhZeitenView',
                Template,
                InternalChildren: [
                    'breakpoint_bin',
                    'stack',
                    'error_page',
                    'timer_group',
                    'elapsed_label',
                    'running_label',
                    'form_box',
                    'project_dropdown',
                    'project_entry',
                    'description_entry',
                    'start_button',
                    'stop_button',
                    'unbilled_group',
                    'entries_group',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly unbilled: GroupRows;
    private readonly entries: GroupRows;
    private entity: AppEntity | null = null;
    private model: TimeViewModel | null = null;
    /** GLib source id of the 1 s tick, or 0 when no timer runs. */
    private tickId = 0;

    /** The entries on screen; each has to hear when the view becomes narrow. */
    private listRows: BhZeitRow[] = [];

    constructor() {
        super();
        this.unbilled = new GroupRows(this._unbilled_group);
        this.entries = new GroupRows(this._entries_group);
        this._breakpoint_bin.connect('notify::current-breakpoint', () => {
            for (const row of this.listRows) row.setNarrow(this.narrow);
        });
        // Phone: the play button becomes a 48 px target at the end of the description row — the
        // form's WrapBox already drops it onto or beside that row (see the blueprints' comment).
        onNarrow(this, (narrow) => {
            this._start_button.set_size_request(narrow ? TOUCH_TARGET : -1, narrow ? TOUCH_TARGET : -1);
        });
        onGone(this, () => this.stopTick());
    }

    private get narrow(): boolean {
        return this._breakpoint_bin.get_current_breakpoint() !== null;
    }

    reload(entity: AppEntity, _year: number): void {
        this.entity = entity;
        this.load(entity);
    }

    private load(entity: AppEntity): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Time entries could not be loaded'),
            load: () => reads.time(entity.id),
            fill: (model) => this.fill(model),
        });
    }

    private refresh(): void {
        if (this.entity) this.load(this.entity);
    }

    private fill(model: TimeViewModel): void {
        // The picker's choice survives a reload: read it before the model it indexes is replaced.
        const picked = this.selectedProjectId();
        this.model = model;
        this.fillProjectChoices(model, picked);
        this.fillTimer(model);
        this.fillUnbilled(model);
        this.fillEntries(model);
        if (process.env.STEUER_APP_DEBUG) {
            console.error(`[app] Zeiten ok: ${model.recent.length} Einträge, ${model.unbilled.length} offene Projekte`);
        }
    }

    // --- Timer ------------------------------------------------------------------------------

    /**
     * The start form offers every project of the entity: the customer is not known before the
     * project is. Without any project the dropdown stays out of the way and the form is the old one.
     */
    private fillProjectChoices(model: TimeViewModel, keep: string | null): void {
        this._project_dropdown.set_model(
            Gtk.StringList.new([_('No project'), ...model.projectList.map((p) => p.name)]),
        );
        const index = model.projectList.findIndex((p) => p.id === keep);
        this._project_dropdown.set_selected(index + 1);
        this._project_dropdown.set_visible(model.projectList.length > 0);
        this.syncProjectEntry();
    }

    private selectedProjectId(): string | null {
        return this.model?.projectList[this._project_dropdown.get_selected() - 1]?.id ?? null;
    }

    private syncProjectEntry(): void {
        const listed = this.selectedProjectId() !== null;
        this._project_entry.set_visible(!listed);
    }

    private fillTimer(model: TimeViewModel): void {
        const running = model.running;
        this._timer_group.set_title(running ? _('Running') : _('Time tracking'));
        this._form_box.set_visible(!running);
        this._stop_button.set_visible(!!running);

        if (!running) {
            this.stopTick();
            this._elapsed_label.set_label('00:00:00');
            this._running_label.set_label(_('No timer running'));
            this._timer_group.set_description(_('Type a project and start. Enter is enough.'));
            return;
        }

        const who = running.contactId ? (model.names.get(running.contactId) ?? '') : _('no customer');
        const label = timeProjectLabel(running, model.projectList);
        this._running_label.set_label([label, running.description, who].filter(Boolean).join(' · '));
        this._timer_group.set_description(null);
        this.updateElapsed();
        this.startTick();
    }

    private startTick(): void {
        if (this.tickId) return;
        this.tickId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this.updateElapsed();
            return GLib.SOURCE_CONTINUE;
        });
    }

    private stopTick(): void {
        if (!this.tickId) return;
        GLib.source_remove(this.tickId);
        this.tickId = 0;
    }

    private updateElapsed(): void {
        const running = this.model?.running;
        if (!running) return;
        const secs = Math.max(0, Math.round((Date.now() - Date.parse(running.startedAt)) / 1000));
        this._elapsed_label.set_label(formatDuration(secs));
    }

    /** A listed project takes the place of the free label; "no project" brings that field back. */
    private _onProject(): void {
        this.syncProjectEntry();
        if (this.selectedProjectId()) this._description_entry.grab_focus();
    }

    private _onStart(): void {
        void this.onStart();
    }

    private _onStop(): void {
        void this.onStop();
    }

    private async onStart(): Promise<void> {
        if (!this.entity) return;
        const projectId = this.selectedProjectId();
        const label = projectId ?? this._project_entry.get_text().trim();
        if (!label) {
            this._project_entry.grab_focus();
            return;
        }
        const description = this._description_entry.get_text().trim();
        try {
            // Same resolution as `start_tracking`: a project fills in its name and customer,
            // a free label that names one project exactly is linked too.
            const target = projectTarget(label, this.model?.projectList ?? []);
            // A label already worked for keeps its customer — otherwise every new entry would have
            // to be assigned by hand although the answer is in the previous entry.
            const contactId =
                target.contactId ??
                this.model?.recent.find((e) => e.project === target.project && e.contactId)?.contactId ??
                null;
            await startTracking({
                entityId: this.entity.id,
                ...target,
                contactId,
                description: description || null,
            });
            this._description_entry.set_text('');
            showToast(fmt(_('Timer running: {project}'), { project: target.project }));
            this.refresh();
        } catch (err) {
            void errorDialog(this, _('The timer could not be started'), errorText(err));
        }
    }

    private async onStop(): Promise<void> {
        if (!this.entity) return;
        try {
            const stopped = await stopTracking(this.entity.id);
            showToast(
                fmt(_('Stopped: {project} · {duration}'), {
                    project: stopped.project,
                    duration: formatDuration(stopped.durationSeconds ?? 0),
                }),
            );
            this.refresh();
        } catch (err) {
            void errorDialog(this, _('The timer could not be stopped'), errorText(err));
        }
    }

    // --- Offene Zeiten ----------------------------------------------------------------------

    private fillUnbilled(model: TimeViewModel): void {
        this.unbilled.fill(model.unbilled.map((row) => this.unbilledRow(row, model)));
        const total = model.unbilled.reduce((sum, r) => sum + r.seconds, 0);
        this._unbilled_group.set_description(
            model.unbilled.length
                ? fmt(_('{hours} h open'), { hours: formatHours(toHours(total)) })
                : _('Everything invoiced.'),
        );
    }

    private unbilledRow(row: TimeViewModel['unbilled'][number], model: TimeViewModel): BhOffeneZeitRow {
        const { contactId } = row;
        const who = contactId ? (model.names.get(contactId) ?? contactId) : _('no customer');
        return new BhOffeneZeitRow(
            {
                title: timeProjectLabel(row, model.projectList),
                subtitle: [
                    fmt(_('{hours} h'), { hours: formatHours(toHours(row.seconds)) }),
                    fmt(_n('{n} entry', '{n} entries', row.entries), { n: row.entries }),
                    who,
                ].join(' · '),
                duration: formatDuration(row.seconds),
            },
            contactId ? () => this.onBill(row.project, contactId, row.seconds) : null,
        );
    }

    private onBill(project: string, contactId: string, seconds: number): void {
        if (!this.entity) return;
        const entityId = this.entity.id;
        const dialog = new BhZeitRechnungDialog({
            project,
            hours: toHours(seconds),
            customer: this.model?.names.get(contactId) ?? contactId,
            onConfirm: async (opts) => {
                try {
                    const result = (await runAction(
                        'create_invoice_from_time',
                        {
                            entityId,
                            contactId,
                            project,
                            hourlyRate: opts.hourlyRate,
                            vatRate: opts.vatRate,
                            roundToMinutes: opts.roundToMinutes,
                        },
                        { origin: 'desktop' },
                    )) as { invoice: { totals: { gross: number } } };
                    showToast(fmt(_('Draft created: {amount} € gross'), { amount: result.invoice.totals.gross }));
                    this.refresh();
                } catch (err) {
                    void errorDialog(this, _('The invoice could not be created'), errorText(err));
                }
            },
        });
        dialog.present(this);
    }

    // --- Tagesliste -------------------------------------------------------------------------

    private fillEntries(model: TimeViewModel): void {
        const days = buildTimeDays(model.recent, model.projectList, model.names);
        this._entries_group.set_description(days.length ? null : _('Nothing tracked yet.'));
        this.listRows = [];
        this.entries.fill(
            days.flatMap((day) => [
                this.dayRow(day),
                ...day.rows.map((item) => {
                    const row = new BhZeitRow(item, {
                        edit: () => this.onEditProject(item.entry, model),
                        remove: () => void this.onDelete(item.entry),
                    });
                    row.setNarrow(this.narrow);
                    this.listRows.push(row);
                    return row;
                }),
            ]),
        );
    }

    /** The day and what it comes to, in the column of the entries' durations. */
    private dayRow(day: TimeDay): BhAmountRow {
        const row = new BhAmountRow().fill({ title: dayText(day) }, day.total, 'heading');
        row.add_css_class('heading');
        return row;
    }

    private onEditProject(entry: TimeEntry, model: TimeViewModel): void {
        const label = timeProjectLabel(entry, model.projectList);
        // The entry's customer narrows the choice; its current project stays offered either way.
        const choices = projectsForContact(model.projectList, entry.contactId);
        const dialog = new BhZeitProjektDialog({
            title: entry.description ? `${label} · ${entry.description}` : label,
            projects: choices,
            current: entry.projectId,
            onConfirm: async (projectId) => {
                try {
                    await assignTimeProject(entry.id, projectId);
                    showToast(projectId ? _('Project assigned') : _('Project removed'));
                    this.refresh();
                } catch (err) {
                    void errorDialog(this, _('The project could not be assigned'), errorText(err));
                }
            },
        });
        dialog.present(this);
    }

    private async onDelete(entry: TimeEntry): Promise<void> {
        const ok = await confirmDialog(this, {
            heading: _('Delete entry?'),
            body: `${entry.project} · ${formatDuration(entry.durationSeconds ?? 0)}${entry.description ? `\n${entry.description}` : ''}`,
            confirmLabel: _('Delete'),
            destructive: true,
        });
        if (!ok) return;
        await removeTimeEntry(entry.id);
        showToast(_('Entry deleted'));
        this.refresh();
    }
}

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
 * Store-only reads/writes (see data/time.ts); entity-scoped, not year-scoped: "is a timer
 * running" and "what is still unbilled" are not questions about a tax year.
 */

import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './zeiten-view.blp?template';
import {
    assignTimeProject,
    buildTimeDays,
    formatDuration,
    loadTimeView,
    projectsForContact,
    removeTimeEntry,
    resolveTimeProject,
    startTracking,
    stopTracking,
    type TimeDay,
    type TimeEntry,
    type TimeListRow,
    timeProjectLabel,
    type TimeViewModel,
    toHours,
} from '../data/time.ts';
import type { TimeRowStatus } from '../../../core/presenters/zeiten.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../entities.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { showToast } from '../toast.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { amountLabel, GroupRows, LoadToken, loadIntoStack, markup } from './util.ts';
import { overflowLabel, pinnableCluster, rowActions } from '../widgets/responsive.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { TOUCH_TARGET } from '../widgets/phone-rules.ts';
import { BhZeitProjektDialog } from './zeit-projekt-dialog.ts';
import { BhZeitRechnungDialog } from './zeit-rechnung-dialog.ts';
import { plainActionRow } from './plain-rows.ts';

/** Status label + colour class per row status — the invoice list's vocabulary (open = amber, done = green). */
const STATUS_META: Record<TimeRowStatus, { label: () => string; css: string }> = {
    open: { label: () => _('Open'), css: 'warning' },
    billed: { label: () => _('Invoiced'), css: 'success' },
    internal: { label: () => _('Internal'), css: 'dim-label' },
};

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

    /** One per visible entry row — the breakpoint flips them all, see entryRow(). */
    private readonly rowWidthHooks: ((narrow: boolean) => void)[] = [];

    constructor() {
        super();
        this.unbilled = new GroupRows(this._unbilled_group);
        this.entries = new GroupRows(this._entries_group);
        // The rows are rebuilt on every reload, so the switch has to be re-applied rather than
        // connected once per row: `current-breakpoint` fires only when the width crosses 450 px,
        // and a row built afterwards would never hear it.
        this._breakpoint_bin.connect('notify::current-breakpoint', () => {
            for (const hook of this.rowWidthHooks) hook(this.narrow);
        });
        this._start_button.connect('clicked', () => void this.onStart());
        this._stop_button.connect('clicked', () => void this.onStop());
        // Enter in either field starts the timer — the whole point is that it costs one gesture.
        this._project_entry.connect('activate', () => void this.onStart());
        // A listed project replaces the free label; "kein Projekt" brings the label field back.
        this._project_dropdown.connect('notify::selected', () => {
            this.syncProjectEntry();
            if (this.selectedProjectId()) this._description_entry.grab_focus();
        });
        this._description_entry.connect('activate', () => void this.onStart());
        // Phone: the play button becomes a 48 px target at the end of the description row — the
        // form's WrapBox already drops it onto or beside that row (see the blueprints' comment).
        onNarrow(this, (narrow) => {
            this._start_button.set_size_request(narrow ? TOUCH_TARGET : -1, narrow ? TOUCH_TARGET : -1);
        });
        this.connect('destroy', () => this.stopTick());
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
            load: () => loadTimeView(entity.id),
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
            const target = resolveTimeProject(this.entity.id, label, null, this.model?.projectList);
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
        this.unbilled.clear();
        if (model.unbilled.length === 0) {
            this._unbilled_group.set_description(_('Everything invoiced.'));
            return;
        }
        const total = model.unbilled.reduce((sum, r) => sum + r.seconds, 0);
        this._unbilled_group.set_description(fmt(_('{hours} h open'), { hours: toHours(total) }));

        for (const row of model.unbilled) {
            const who = row.contactId ? (model.names.get(row.contactId) ?? row.contactId) : _('no customer');
            const action = plainActionRow({
                title: timeProjectLabel(row, model.projectList),
                subtitle: [
                    fmt(_('{hours} h'), { hours: toHours(row.seconds) }),
                    fmt(_n('{n} entry', '{n} entries', row.entries), { n: row.entries }),
                    who,
                ].join(' · '),
            });
            action.add_suffix(
                new Gtk.Label({ label: formatDuration(row.seconds), cssClasses: ['numeric', 'dim-label'] }),
            );
            if (row.contactId) {
                const bill = new Gtk.Button({
                    label: _('Invoice'),
                    valign: Gtk.Align.CENTER,
                    tooltipText: _('Create an invoice draft from this time'),
                });
                bill.connect('clicked', () => this.onBill(row.project, row.contactId as string, row.seconds));
                action.add_suffix(bill);
            } else {
                // Without a customer there is nobody to invoice — say so instead of offering a
                // button that can only fail.
                const hint = new Gtk.Label({ label: _('Customer missing'), cssClasses: ['dim-label'] });
                action.add_suffix(hint);
            }
            this.unbilled.add(action);
        }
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
        this.entries.clear();
        // The rows are gone, so are their hooks — entryRow() registers the new ones.
        this.rowWidthHooks.length = 0;
        const days = buildTimeDays(model.recent, model.projectList, model.names);
        if (days.length === 0) {
            this._entries_group.set_description(_('Nothing tracked yet.'));
            return;
        }
        this._entries_group.set_description(null);

        for (const day of days) {
            this.entries.add(this.dayHeader(day));
            for (const row of day.rows) this.entries.add(this.entryRow(row));
        }
    }

    /** Date left, the day's total right — the same column the entries' durations sit in. */
    private dayHeader(day: TimeDay): Adw.ActionRow {
        const title =
            day.relative === 'today'
                ? _('Today')
                : day.relative === 'yesterday'
                  ? _('Yesterday')
                  : // The only date in the UI spelled with words. `undefined` takes the process
                    // locale, so a German user reads "Mi., 16. September" exactly as before.
                    new Date(`${day.day}T12:00:00`).toLocaleDateString(undefined, {
                        weekday: 'short',
                        day: '2-digit',
                        month: 'long',
                        year: 'numeric',
                    });
        const header = new Adw.ActionRow({ title: markup(title), activatable: false, cssClasses: ['heading'] });
        header.add_suffix(amountLabel(day.total, { heading: true }));
        return header;
    }

    /**
     * Fixed columns, every row: start time · title/subtitle · duration · status · edit · delete.
     * A billed entry keeps its buttons (insensitive) so no column moves between rows.
     */
    private entryRow(item: TimeListRow): Adw.ActionRow {
        const { entry } = item;
        const subtitle = [item.project, item.customer, item.estimated ? _('estimated') : null].filter(Boolean);
        const row = new Adw.ActionRow({
            title: markup(item.title),
            subtitle: markup(subtitle.join(' · ')),
            tooltipText: item.title,
        });
        row.add_prefix(
            new Gtk.Label({
                label: item.time,
                widthChars: 5,
                cssClasses: ['numeric', 'dim-label'],
                valign: Gtk.Align.CENTER,
            }),
        );
        // Duration, status and the two buttons as one wrapping cluster — see rowActions().
        const actions = rowActions([
            amountLabel(item.duration),
            new Gtk.Label({
                label: STATUS_META[item.status].label(),
                cssClasses: ['caption', STATUS_META[item.status].css],
                widthChars: 11,
                xalign: 0.5,
                valign: Gtk.Align.CENTER,
            }),
        ]);
        row.add_suffix(actions);
        // …but only wrap when the view really is narrow, see pinnableCluster().
        const pin = pinnableCluster(actions);
        // One line each, ellipsized, is the layout this row has always had on a desktop. It is also
        // what made a 390 px row read "Ko…" / "Bu…": an ellipsizing label reports a minimum width of
        // almost nothing, so the row gave everything to the suffixes. Letting both wrap below the
        // breakpoint gives the text column a real floor — its longest word — which is what pushes
        // the cluster onto its own line instead of the title into an ellipsis.
        const applyWidth = (narrow: boolean): void => {
            row.set_title_lines(narrow ? 0 : 1);
            row.set_subtitle_lines(narrow ? 0 : 1);
            pin(narrow);
        };
        applyWidth(this.narrow);
        this.rowWidthHooks.push(applyWidth);

        const edit = new Gtk.Button({
            iconName: 'document-edit-symbolic',
            valign: Gtk.Align.CENTER,
            tooltipText: item.editable ? _('Assign project') : _('Already invoiced'),
            sensitive: item.editable,
            cssClasses: ['flat'],
        });
        edit.connect('clicked', () => this.onEditProject(entry, this.model as TimeViewModel));
        // Both tooltips read "Already invoiced" once an entry is locked, which is no help at all
        // in a phone's overflow menu — so each button says there what it does.
        actions.append(overflowLabel(edit, _('Assign project')));
        const del = new Gtk.Button({
            iconName: 'user-trash-symbolic',
            valign: Gtk.Align.CENTER,
            tooltipText: item.editable ? _('Delete entry') : _('Already invoiced'),
            sensitive: item.editable,
            cssClasses: ['flat'],
        });
        del.connect('clicked', () => void this.onDelete(entry));
        actions.append(overflowLabel(del, _('Delete entry')));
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

/**
 * Fristen — what is due, what is overdue, and what has been filed but not paid.
 *
 * `data/fristen.ts` has implemented all three layers for a while and was imported by NOTHING: a
 * grep for `loadFristen` found only its own definition. The CLI and the MCP have
 * the tools, the web UI has `bh-fristen-view.ts` — the native app had no way to see any of it.
 *
 * Which makes it the cheapest big win in the whole plan: the work is done, the data is there, and
 * a deadline nobody is shown is a deadline that gets missed.
 *
 * Deliberately NOT entity-scoped. Every other view is about one firm in one year; this is the one
 * "damit ich das nicht vergesse" screen, and a Frist you cannot see because you happen to have a
 * different entity selected is exactly the Frist you miss.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { AppEntity } from '../entities.ts';
import { filingEventLabel } from '../../../core/actions/filing-events.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import {
    type FilingEventItem,
    type FristenData,
    loadFristen,
    type OffeneSteuerzahlung,
    type OpenItem,
    type SteuerTermin,
} from '../data/fristen.ts';
import { showToast } from '../toast.ts';
import { amountLabel, cappedDescription, GroupRows, LoadToken, loadIntoStack, markup } from './util.ts';
import { rowActions, phoneRowActions } from '../widgets/responsive.ts';
import { errorDialog } from './dialogs.ts';
import { BhFilingEventDialog } from './filing-event-dialog.ts';
import { errorText } from '../error-text.ts';
import { BhFristErledigenDialog, type FristAction, type FristTarget } from './frist-erledigen-dialog.ts';
import { _, _n, fmt } from '../i18n.ts';

/** How a due date reads, and how urgent it looks. */
function urgency(daysUntil: number | null, overdue: boolean): { text: string; css: string } {
    if (overdue) {
        const days = daysUntil == null ? null : Math.abs(daysUntil);
        return {
            text: days == null ? _('overdue') : fmt(_n('overdue by {n} day', 'overdue by {n} days', days), { n: days }),
            css: 'error',
        };
    }
    if (daysUntil == null) return { text: _('no deadline'), css: 'dim-label' };
    if (daysUntil === 0) return { text: _('due today'), css: 'warning' };
    if (daysUntil === 1) return { text: _('due tomorrow'), css: 'warning' };
    // Two weeks is the point where a Frist stops being "later" and becomes something to act on.
    return {
        text: fmt(_n('in {n} day', 'in {n} days', daysUntil), { n: daysUntil }),
        css: daysUntil <= 14 ? 'warning' : 'dim-label',
    };
}

export class BhFristenView extends Adw.Bin {
    static {
        GObject.registerClass({ GTypeName: 'BhFristenView' }, this);
    }

    private readonly stack = new Gtk.Stack({ transitionType: Gtk.StackTransitionType.CROSSFADE });
    private readonly errorPage = new Adw.StatusPage({
        iconName: 'dialog-error-symbolic',
        title: _('Deadlines could not be loaded'),
    });
    private readonly token = new LoadToken();

    private readonly letters = new Adw.PreferencesGroup({ title: _('From the tax office') });
    private readonly zahlungen = new Adw.PreferencesGroup({ title: _('Open tax payments') });
    private readonly termine = new Adw.PreferencesGroup({ title: _('Upcoming tax dates') });
    private readonly posten = new Adw.PreferencesGroup({ title: _('Open items') });
    private readonly lettersRows: GroupRows;
    private readonly zahlungenRows: GroupRows;
    private readonly termineRows: GroupRows;
    private readonly postenRows: GroupRows;
    /** The layers' descriptions, each under the phone's two-line cap (set once, used per fill). */
    private readonly lettersDescription: ReturnType<typeof cappedDescription>;
    private readonly zahlungenDescription: ReturnType<typeof cappedDescription>;
    private readonly termineDescription: ReturnType<typeof cappedDescription>;
    private readonly postenDescription: ReturnType<typeof cappedDescription>;

    constructor() {
        super();
        this.lettersDescription = cappedDescription(this.letters);
        this.zahlungenDescription = cappedDescription(this.zahlungen);
        this.termineDescription = cappedDescription(this.termine);
        this.postenDescription = cappedDescription(this.posten);

        const loading = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            valign: Gtk.Align.CENTER,
            halign: Gtk.Align.CENTER,
            spacing: 12,
        });
        loading.append(new Adw.Spinner({ widthRequest: 32, heightRequest: 32 }));
        loading.append(new Gtk.Label({ label: _('Loading deadlines …'), cssClasses: ['dim-label'] }));
        this.stack.add_named(loading, 'loading');
        this.stack.add_named(this.errorPage, 'error');

        const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 18 });
        // A letter comes first: its deadline is set by the tax office and ends a right (to object, to
        // explain). Then the money it is waiting for, which accrues Säumniszuschläge.
        const add = new Gtk.Button({
            iconName: 'list-add-symbolic',
            tooltipText: _('Add a letter or note'),
            valign: Gtk.Align.CENTER,
            cssClasses: ['flat'],
        });
        add.connect('clicked', () => this.openLetter(null));
        this.letters.set_header_suffix(add);
        box.append(this.letters);
        box.append(this.zahlungen);
        box.append(this.termine);
        box.append(this.posten);

        const clamp = new Adw.Clamp({
            maximumSize: 900,
            marginTop: 18,
            marginBottom: 18,
            marginStart: 12,
            marginEnd: 12,
            child: box,
        });
        this.stack.add_named(
            new Gtk.ScrolledWindow({ hscrollbarPolicy: Gtk.PolicyType.NEVER, vexpand: true, child: clamp }),
            'content',
        );

        this.lettersRows = new GroupRows(this.letters);
        this.zahlungenRows = new GroupRows(this.zahlungen);
        this.termineRows = new GroupRows(this.termine);
        this.postenRows = new GroupRows(this.posten);
        this.set_child(this.stack);
    }

    /** Entity and year are ignored on purpose — see the module note. */
    reload(_entity: AppEntity, _year: number): void {
        this.reloadSelf();
    }

    private fill(data: FristenData): void {
        this.fillLetters(data.letters, data.errors.letters);
        this.fillZahlungen(data.steuerzahlungen, data.errors.steuerzahlungen);
        this.fillTermine(data.steuertermine, data.errors.steuertermine);
        this.fillPosten(data.openItems, data.errors.openItems);
    }

    /**
     * A layer that failed says so IN PLACE, rather than blanking the view.
     *
     * The layers have independent sources — Paperless, the ELSTER configs, the filing register — so one being unreachable is a hole, not a broken screen. Saying which one is out
     * also tells the user which numbers they should not trust right now.
     */
    private errorRow(message: string): Adw.ActionRow {
        const row = new Adw.ActionRow({ title: _('Could not be loaded'), subtitle: markup(message) });
        row.set_subtitle_lines(0);
        row.add_prefix(new Gtk.Image({ iconName: 'dialog-warning-symbolic', cssClasses: ['warning'] }));
        return row;
    }

    // ── Schreiben, Bescheide, Notizen ─────────────────────────────────────────────────────────

    private fillLetters(items: FilingEventItem[], error?: string): void {
        this.lettersRows.clear();
        this.lettersDescription.set(
            _(
                'Letters and notices about filed returns, and what to do differently in the next one. The end of an objection period is estimated — check the instructions in the notice.',
            ),
        );
        if (error) {
            this.lettersRows.add(this.errorRow(error));
            return;
        }
        if (items.length === 0) {
            this.lettersRows.add(this.emptyRow(_('Nothing to answer or check')));
            return;
        }
        for (const item of items) {
            const sub = [
                item.entityName,
                filingEventLabel(item.type),
                item.dueDate ? fmt(_('due {date}'), { date: deDate(item.dueDate) }) : null,
                item.note,
            ].filter(Boolean);
            const row = new Adw.ActionRow({
                title: markup(item.filing),
                subtitle: markup(sub.join('  ·  ')),
                activatable: true,
            });
            row.set_subtitle_lines(0);
            row.connect('activated', () => this.openLetter(item));
            if (item.dueDate) {
                const u = urgency(item.daysUntil, item.overdue);
                row.add_suffix(
                    new Gtk.Label({ label: u.text, cssClasses: ['caption', u.css], valign: Gtk.Align.CENTER }),
                );
            }
            const done = new Gtk.Button({ label: _('Done'), valign: Gtk.Align.CENTER });
            done.connect('clicked', () => void this.closeLetter(item));
            const cluster = rowActions([]);
            cluster.append(done);
            phoneRowActions(cluster);
            row.add_suffix(cluster);
            this.lettersRows.add(row);
        }
    }

    private openLetter(item: FilingEventItem | null): void {
        new BhFilingEventDialog(item, (message) => {
            showToast(message);
            this.reloadSelf();
        }).openOver(this);
    }

    private async closeLetter(item: FilingEventItem): Promise<void> {
        try {
            const closedAt = new Date().toISOString().slice(0, 10);
            await runAction('update_filing_event', { id: item.id, closedAt }, { origin: 'desktop' });
            showToast(_('Marked as done'));
            this.reloadSelf();
        } catch (err) {
            void errorDialog(this, _('Could not save'), errorText(err));
        }
    }

    // ── Offene Steuerzahlungen ────────────────────────────────────────────────────────────────

    private fillZahlungen(items: OffeneSteuerzahlung[], error?: string): void {
        this.zahlungenRows.clear();
        this.zahlungenDescription.set(
            _(
                'Filed, but not yet recorded as paid. Amounts and dates are estimated from the rules — check them against the notice and the bank statement.',
            ),
        );
        if (error) {
            this.zahlungenRows.add(this.errorRow(error));
            return;
        }
        if (items.length === 0) {
            this.zahlungenRows.add(this.emptyRow(_('No open tax payments')));
            return;
        }
        for (const z of items) {
            const u = urgency(z.daysUntil, z.overdue);
            const sub = [
                z.entityName,
                z.dueDate ? fmt(_('due {date}'), { date: deDate(z.dueDate) }) : z.note,
                u.text,
            ].filter(Boolean);
            const row = new Adw.ActionRow({ title: markup(z.label), subtitle: markup(sub.join('  ·  ')) });
            row.set_subtitle_lines(0);
            // Amount and the `Paid` action as one cluster, so the phone knows both children: the
            // lone action stays a button there (one action is the row rule) but gets its 48 px
            // target — see `rowActions()` / `phoneRowActions()`.
            const cluster = rowActions([amountLabel(eur(z.amount), { accent: z.overdue ? 'error' : undefined })]);
            cluster.append(
                this.erledigenButton(
                    _('Paid'),
                    {
                        entityId: z.entityId,
                        kind: z.kind,
                        period: z.period,
                        label: z.label,
                        amount: z.amount,
                    },
                    'paid',
                ),
            );
            phoneRowActions(cluster);
            row.add_suffix(cluster);
            this.zahlungenRows.add(row);
        }
    }

    // ── Kommende Steuertermine ────────────────────────────────────────────────────────────────

    private fillTermine(items: SteuerTermin[], error?: string): void {
        this.termineRows.clear();
        this.termineDescription.set(
            _('Standard deadlines from the entities’ master data — not yet recorded as filed.'),
        );
        if (error) {
            this.termineRows.add(this.errorRow(error));
            return;
        }
        if (items.length === 0) {
            this.termineRows.add(this.emptyRow(_('No upcoming tax dates')));
            return;
        }
        for (const t of items) {
            const u = urgency(t.daysUntil, t.overdue);
            const row = new Adw.ActionRow({
                title: markup(t.label),
                subtitle: markup([t.entityName, fmt(_('due {date}'), { date: deDate(t.dueDate) })].join('  ·  ')),
            });
            row.add_suffix(new Gtk.Label({ label: u.text, cssClasses: ['caption', u.css], valign: Gtk.Align.CENTER }));
            // Same envelope as `Paid` above: one action stays a button, but on a phone it is 48 px.
            const cluster = rowActions([]);
            cluster.append(
                this.erledigenButton(
                    _('Filed'),
                    {
                        entityId: t.entityId,
                        kind: t.kind,
                        period: t.period,
                        label: t.label,
                    },
                    'filed',
                ),
            );
            phoneRowActions(cluster);
            row.add_suffix(cluster);
            this.termineRows.add(row);
        }
    }

    // ── Offene Posten ─────────────────────────────────────────────────────────────────────────

    private fillPosten(items: OpenItem[], error?: string): void {
        this.postenRows.clear();
        this.postenDescription.set(_('Receipts with payment status “open”.'));
        if (error) {
            this.postenRows.add(this.errorRow(error));
            return;
        }
        if (items.length === 0) {
            this.postenRows.add(this.emptyRow(_('No open items')));
            return;
        }
        for (const item of items) {
            const u = urgency(item.daysUntil, item.overdue);
            const sub = [
                item.correspondent,
                item.dueDate ? fmt(_('due {date}'), { date: deDate(item.dueDate) }) : null,
                u.text,
            ].filter(Boolean);
            const row = new Adw.ActionRow({
                title: markup(item.title?.trim() || fmt(_('Receipt #{id}'), { id: item.id })),
                subtitle: markup(sub.join('  ·  ')),
            });
            if (item.amount != null) {
                row.add_suffix(amountLabel(eur(item.amount), { accent: item.overdue ? 'error' : undefined }));
            }
            this.postenRows.add(row);
        }
    }

    /**
     * The action that makes this list a tool instead of a notice board.
     *
     * The register was CLI- and MCP-only, so a deadline could be seen and not ticked off — and a
     * list you cannot act on is a list you stop opening. The button sits ON the row it silences.
     */
    private erledigenButton(label: string, target: FristTarget, action: FristAction): Gtk.Button {
        // NOT `.flat`: a flat button with a TEXT label at the end of a list row renders as bold
        // text and stops reading as something you can press — the affordance disappears exactly
        // where the whole point is that the row is actionable. Flat suits icon suffixes, not this.
        const button = new Gtk.Button({ label, valign: Gtk.Align.CENTER });
        button.connect('clicked', () => {
            const dialog = new BhFristErledigenDialog(target, action, (message, changed) => {
                showToast(message);
                // The register decides what the Fristen layers still report, so reload the whole
                // view rather than removing the row here — the other layers may change too.
                if (changed) this.reloadSelf();
            });
            dialog.present(this);
        });
        return button;
    }

    /** Reload without needing the entity/year the view deliberately ignores. */
    private reloadSelf(): void {
        loadIntoStack({
            stack: this.stack,
            errorPage: this.errorPage,
            token: this.token,
            errorContext: _('Deadlines could not be loaded'),
            load: () => loadFristen(),
            fill: (data) => this.fill(data),
        });
    }

    /** "Nothing here" reads as reassurance in this view, not as a missing feature. */
    private emptyRow(title: string): Adw.ActionRow {
        const row = new Adw.ActionRow({ title, cssClasses: ['dim-label'] });
        row.add_prefix(new Gtk.Image({ iconName: 'object-select-symbolic', cssClasses: ['success'] }));
        return row;
    }
}

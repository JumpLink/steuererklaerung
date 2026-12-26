/**
 * <BhRechnungenView> — the Rechnungen view.
 *
 * Mirrors the web bh-rechnungen-view: the recurring-invoice reminders (overdue · due-soon ·
 * upcoming) and the full list of issued invoices from the entity's back-end. The recurring part is
 * a synchronous local read (rendered at once); the issued list is an outbound fetch (Qonto), loaded
 * async into its own group with its own loading/error state. Draft creation (a write) is deferred.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './rechnungen-view.blp';
import {
    type InvoiceCapabilities,
    loadCapabilities,
    loadInvoicingBlock,
    loadOutgoingInvoices,
    loadRecurring,
    type OutgoingInvoiceSummary,
    type RecurringDueEntry,
    selectInvoicesForYear,
} from '../../../core/presenters/rechnungen.ts';
import type { AppEntity } from '../entities.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { loadRecurringInvoices } from '../../../core/config/index.ts';
import { loadEntityMailStatus, withLegacySent } from '../../../core/actions/send-invoice-email.ts';
import type { InvoiceMailRecord } from '@steuererklaerung/store';
import { type DisplayInvoiceStatus, displayInvoiceStatus, invoiceStatusLabel } from '../../../core/invoices/status.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { CreateRecurringResult } from '../../../core/actions/recurring-invoices.ts';
import { listSchedules } from '../../../core/actions/recurring-schedules.ts';
import type { RecurringInvoice } from '../../../core/config/schema/recurring.ts';
import { BhWiederkehrendDialog } from './wiederkehrend-dialog.ts';
import { GroupRows, LoadToken, amountLabel, emptyState, loadIntoStack, markup } from './util.ts';
import { BhKpiReihe } from './kpi-reihe.ts';
import { BhRechnungDetailDialog } from './rechnung-detail-dialog.ts';
import { BhRechnungVersandDialog } from './rechnung-versand-dialog.ts';
import { BhRechnungFormDialog } from './rechnung-form-dialog.ts';
import { errorDialog } from './dialogs.ts';
import { showToast } from '../toast.ts';
import {
    boundRowText,
    chipScroller,
    hideOnPhone,
    pinnableCluster,
    rowActions,
    wrapButtonLabel,
} from '../widgets/responsive.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { phoneSubtitleLines, recurringSummaryParts } from '../widgets/phone-rules.ts';
import { headerActionsChanged } from '../widgets/header-actions.ts';
import { BhAiJobDialog } from '../widgets/ai-job-dialog.ts';
import { aiJobSummaryLines } from '../widgets/ai-job-summary.ts';
import type { ViewAction } from '../view.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { confirmDialog } from './dialogs.ts';
import { extractInvoiceFields } from '../../../core/actions/paperless/extract-invoice.ts';
import { loadPaperlessConfig } from '../../../core/config/index.ts';

/** Status label + colour class for a recurring reminder. */
const DUE_META: Record<string, { label: string; css: string }> = {
    overdue: { label: _p('recurring status', 'overdue'), css: 'error' },
    'due-soon': { label: _p('recurring status', 'due soon'), css: 'warning' },
    upcoming: { label: _p('recurring status', 'planned'), css: 'dim-label' },
    paused: { label: _p('recurring status', 'paused'), css: 'dim-label' },
    cancelled: { label: _p('recurring status', 'cancelled'), css: 'dim-label' },
};

/** GTK css class per normalized display status (shared vocabulary from invoices/status.ts). */
const STATUS_CSS: Record<DisplayInvoiceStatus, string> = {
    draft: 'dim-label',
    open: 'warning',
    overdue: 'error',
    paid: 'success',
    cancelled: 'dim-label',
};

/** Filter chips over the issued-invoice list. */
const FILTERS: { key: 'all' | DisplayInvoiceStatus; label: string }[] = [
    { key: 'all', label: _('All') },
    { key: 'draft', label: _('Drafts') },
    { key: 'open', label: _p('invoice status', 'Open') },
    { key: 'overdue', label: _p('invoice status', 'Overdue') },
    { key: 'paid', label: _p('invoice status', 'Paid') },
    { key: 'cancelled', label: _p('invoice status', 'Cancelled') },
];

export class BhRechnungenView extends Adw.Bin {
    declare private _breakpoint_bin: Adw.BreakpointBin;
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _notice_page: Adw.StatusPage;
    declare private _kpi_box: Gtk.Box;
    declare private _recurring_group: Adw.PreferencesGroup;
    declare private _invoices_toolbar: Gtk.Box;
    declare private _invoices_group: Adw.PreferencesGroup;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungenView',
                Template,
                InternalChildren: [
                    'breakpoint_bin',
                    'stack',
                    'error_page',
                    'notice_page',
                    'kpi_box',
                    'recurring_group',
                    'invoices_toolbar',
                    'invoices_group',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly invoicesToken = new LoadToken();
    /** STEUER_APP_INVOICE_DETAIL fires once, not on every reload the dialog triggers. */
    private detailHookDone = false;
    private readonly recurring: GroupRows;
    private readonly invoices: GroupRows;
    private readonly aiJobDialog = new BhAiJobDialog();
    private entity: AppEntity | null = null;
    private year = new Date().getFullYear();
    private capabilities: InvoiceCapabilities | null = null;
    private paperlessReady = false;
    /** Kept so a resize across the phone width can rebuild the block without a reload. */
    private recurringEntries: RecurringDueEntry[] | null = null;
    private phone = false;
    private allInvoices: OutgoingInvoiceSummary[] = [];
    /** Latest mail attempt per invoice id, for the list badge. */
    private mailStatus = new Map<string, InvoiceMailRecord>();
    private filter: 'all' | DisplayInvoiceStatus = 'all';
    /** The status chips, so the empty state can put them back to "Alle". */
    private filterButtons: Gtk.ToggleButton[] = [];
    // Recomputed on read, not cached at construction, so a long-running session that crosses
    // midnight derives "überfällig" against the current day (matches rechnung-detail-dialog).
    private get today(): string {
        return new Date().toISOString().slice(0, 10);
    }

    /**
     * One per visible row, kept per list because the two lists are cleared independently — the
     * breakpoint flips them all, see boundRowText().
     */
    private readonly textPins: Record<'recurring' | 'invoices', ((narrow: boolean) => void)[]> = {
        recurring: [],
        invoices: [],
    };

    constructor() {
        super();
        this.recurring = new GroupRows(this._recurring_group);
        this.invoices = new GroupRows(this._invoices_group);
        // The window's width, not the pane's: the recurring block folds into one expander row on a
        // phone, and a desktop window with a narrow content pane must keep the group.
        onNarrow(this, (narrow) => {
            if (narrow === this.phone) return;
            this.phone = narrow;
            if (this.recurringEntries) this.fillRecurring(this.recurringEntries);
        });
        // Both lists are rebuilt on every reload, so the switch is re-applied per row rather than
        // connected once: `current-breakpoint` fires only when the width crosses 450 px, and a row
        // built afterwards would never hear it (same reasoning as laufende-kosten-view).
        this._breakpoint_bin.connect('notify::current-breakpoint', () => {
            for (const list of Object.values(this.textPins)) for (const pin of list) pin(this.narrow);
        });
    }

    private get narrow(): boolean {
        return this._breakpoint_bin.get_current_breakpoint() !== null;
    }

    /** Bound a row's text and register the switch, in the view's current width state. */
    private pinRowText(list: 'recurring' | 'invoices', row: Adw.ActionRow): void {
        // Cap the subtitle at two lines on a phone so a long description does not make the row
        // taller than the content is worth; the desktop keeps one line so the suffix cluster fits.
        const pin = boundRowText(row, { narrowSubtitleLines: phoneSubtitleLines(true) });
        pin(this.narrow);
        this.textPins[list].push(pin);
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        if (year > 0) this.year = year;
        // The Qonto credentials are global, so an entity without its own Qonto account must not show
        // (or create) another entity's invoices — say so instead of loading anything.
        const block = loadInvoicingBlock(entity.id);
        if (block) {
            this.token.next(); // drop any load still in flight for the previous entity
            this.invoicesToken.next();
            this._notice_page.set_description(block);
            this._stack.set_visible_child_name('notice');
            return;
        }
        try {
            this.capabilities = loadCapabilities(entity.id);
        } catch {
            this.capabilities = null;
        }
        try {
            loadPaperlessConfig();
            this.paperlessReady = true;
        } catch {
            this.paperlessReady = false;
        }
        // Whether this entity can create a draft at all is what headerActions() answers, and the
        // window asked before this line ran.
        headerActionsChanged(this);
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Invoices could not be loaded'),
            load: () => loadRecurring(entity.id), // synchronous
            fill: (entries) => {
                this.fillRecurring(entries);
                if (process.env.STEUER_APP_DEBUG) console.error(`[app] Rechnungen ok: ${entries.length} wiederkehrend`);
                this.loadInvoices(entity); // the outbound listing fills its group async
            },
        });
    }

    /** The display status of an invoice (normalized + overdue-derived). */
    private dispStatus(inv: OutgoingInvoiceSummary): DisplayInvoiceStatus {
        return displayInvoiceStatus(inv.status, inv.dueDate, this.today);
    }

    private fillRecurring(entries: RecurringDueEntry[]): void {
        this.recurringEntries = entries;
        this.recurring.clear();
        // The rows are gone, so are their pins — recurringRow() registers the new ones.
        this.textPins.recurring.length = 0;
        const overdue = entries.filter((e) => e.status === 'overdue').length;
        const soon = entries.filter((e) => e.status === 'due-soon').length;
        const collapse = this.phone && entries.length > 0;
        this._recurring_group.set_description(
            collapse
                ? null
                : entries.length
                  ? fmt(_('{overdue} overdue · {soon} due soon · {total} total'), {
                        overdue,
                        soon,
                        total: entries.length,
                    })
                  : _('none recorded'),
        );
        if (entries.length === 0) {
            this.recurring.add(
                emptyState({
                    icon: 'view-refresh-symbolic',
                    title: _('No recurring invoices'),
                    description: _(
                        'What is billed the same every year or month — hosting, maintenance, ' +
                            'rent — is set up here once and then reminds you by itself.',
                    ),
                    action: { label: _('Add recurring invoice'), run: () => this.editSchedule(null) },
                }),
            );
            return;
        }
        if (!collapse) {
            for (const e of entries) this.recurring.add(this.recurringRow(e));
            return;
        }
        // On a phone the block is one row titled with its summary, so the page opens on the invoice
        // list instead of two draft buttons.
        const labels = {
            overdue: (n: number) => fmt(_('{n} overdue'), { n }),
            soon: (n: number) => fmt(_('{n} due soon'), { n }),
            total: (n: number) => fmt(_('{n} total'), { n }),
        };
        const expander = new Adw.ExpanderRow({
            title: markup(
                recurringSummaryParts(overdue, soon, entries.length)
                    .map((p) => labels[p.kind](p.n))
                    .join(' · '),
            ),
        });
        // Dev/testing hook: screenshot the expanded state of the recurring block without having to
        // synthesise a tap through the devtools control plane.
        if (process.env.STEUER_APP_EXPAND_RECURRING === '1') expander.set_expanded(true);
        for (const e of entries) expander.add_row(this.recurringRow(e));
        this.recurring.add(expander);
    }

    /**
     * Open the schedule editor. `null` creates one.
     *
     * The dashboard entry carries only what a REMINDER needs, so an edit re-reads the schedule from
     * the manifest by id — editing a projection would write back whatever the projection dropped.
     */
    private editSchedule(id: string | null): void {
        const entity = this.entity;
        if (!entity) return;
        let existing: RecurringInvoice | null = null;
        if (id) {
            existing = listSchedules(entity.id).find((s) => s.id === id) ?? null;
            if (!existing) {
                showToast(fmt(_('Recurring item “{id}” not found.'), { id }));
                return;
            }
        }
        const dialog = new BhWiederkehrendDialog(entity, existing, (message, changed) => {
            showToast(message);
            if (changed) this.reload(entity, this.year);
        });
        dialog.present(this);
    }

    private recurringRow(e: RecurringDueEntry): Adw.ActionRow {
        const meta = DUE_META[e.status] ?? DUE_META.upcoming;
        const when =
            e.daysUntilDue < 0
                ? fmt(_n('{n} day overdue', '{n} days overdue', Math.abs(e.daysUntilDue)), {
                      n: Math.abs(e.daysUntilDue),
                  })
                : e.daysUntilDue === 0
                  ? _('today')
                  : fmt(_n('in {n} day', 'in {n} days', e.daysUntilDue), { n: e.daysUntilDue });
        const what = e.description || e.domains.join(', ') || e.customer;
        const sub = [
            what,
            fmt(_('due {date} ({when})'), { date: deDate(e.dueDate), when }),
            e.lastInvoiceNumber ? fmt(_('last {number}'), { number: e.lastInvoiceNumber }) : null,
        ].filter(Boolean);
        const row = new Adw.ActionRow({ title: markup(e.customer), subtitle: markup(sub.join(' · ')) });
        this.pinRowText('recurring', row);
        // Amount, badge and the two buttons as one wrapping cluster — see rowActions().
        const actions = rowActions([amountLabel(eur(e.totals.gross)), this.badge(meta.label, meta.css)]);
        row.add_suffix(actions);
        // On a phone the two buttons fold into one overflow menu, see phoneRowActions().
        const pin = pinnableCluster(actions);
        pin(this.narrow);
        this.textPins.recurring.push(pin);
        // A paused/cancelled schedule stays read-only; the rest get a one-click "draft from template"
        // button. This uses the recurring path (createRecurringInvoiceDraft → provider.createDraft
        // directly), so it works for the Qonto back-end too — unlike the form-based "Neue Rechnung",
        // which the createForm capability gates off for Qonto. So gate on status, not capabilities.
        if (e.status !== 'paused' && e.status !== 'cancelled') {
            const btn = new Gtk.Button({
                label: _('Create draft'),
                cssClasses: ['suggested-action'],
                valign: Gtk.Align.CENTER,
            });
            btn.connect('clicked', () => void this.createDraftFromRecurring(e, btn));
            actions.append(wrapButtonLabel(btn));
        }
        // Every schedule is editable, including a paused one — pausing is how you park something
        // you intend to come back to, and coming back means changing it.
        const edit = new Gtk.Button({ iconName: 'document-edit-symbolic', valign: Gtk.Align.CENTER });
        edit.add_css_class('flat');
        edit.set_tooltip_text(_('Edit recurring item'));
        edit.connect('clicked', () => this.editSchedule(e.id));
        actions.append(edit);
        return row;
    }

    /**
     * Create a DRAFT invoice from a recurring schedule's template, then advance the schedule (the
     * same core path the CLI/web use). The write advanced the schedule and created a draft — not a
     * one-tap-reversible edit — so we confirm with a plain toast (draft number when the back-end
     * assigned one) and refresh both the reminders (rolled-forward due date) and the issued list.
     */
    private async createDraftFromRecurring(e: RecurringDueEntry, btn: Gtk.Button): Promise<void> {
        if (!this.entity) return;
        btn.set_sensitive(false);
        btn.set_label(_('Creating draft …'));
        try {
            const result = (await runAction(
                'create_recurring_invoice_draft',
                { id: e.id },
                { origin: 'desktop' },
            )) as CreateRecurringResult;
            showToast(
                result.draft?.number
                    ? fmt(_('Draft {number} created'), { number: result.draft.number })
                    : _('Draft created'),
            );
            // fillRecurring rebuilds the rows (this button included); safe — nothing touches btn after.
            this.fillRecurring(loadRecurring(this.entity.id));
            this.loadInvoices(this.entity);
        } catch (err) {
            btn.set_sensitive(true);
            btn.set_label(_('Create draft'));
            await errorDialog(this, _('Draft failed'), errorText(err));
        }
    }

    private loadInvoices(entity: AppEntity): void {
        this.invoices.clear();
        this.invoices.add(new Adw.ActionRow({ title: _('Loading invoices from the back end …') }));
        const token = this.invoicesToken.next();
        loadOutgoingInvoices(entity.id)
            .then((list) => {
                if (token !== this.invoicesToken.current) return;
                if (process.env.STEUER_APP_DEBUG)
                    console.error(`[app] Rechnungen-Liste ok: ${list.length} ausgestellt`);
                this.fillInvoices(list);
                this.reconcileSchedules(entity, list);
                // STEUER_APP_MAIL_DIALOG=1 (dev/testing hook): open the mail dialog on the first
                // invoice that has a number, so the Versandkonto state can be captured.
                const first = list.find((i) => i.number && i.status !== 'draft');
                if (process.env.STEUER_APP_MAIL_DIALOG === '1' && first) {
                    const versand = new BhRechnungVersandDialog();
                    versand.onSent = () => this.loadInvoices(entity);
                    versand.open(this, entity, first, null);
                }
                // STEUER_APP_INVOICE_DETAIL=<Rechnungsnummer> (dev/testing hook): open that invoice's
                // detail dialog once, e.g. to capture the Doppelzahlung warning.
                const wanted = process.env.STEUER_APP_INVOICE_DETAIL;
                const target = wanted && !this.detailHookDone ? list.find((i) => i.number === wanted) : undefined;
                if (target) {
                    this.detailHookDone = true;
                    this.openDetail(target);
                }
            })
            .catch((err: unknown) => {
                if (token !== this.invoicesToken.current) return;
                this.invoices.clear();
                this.invoices.add(
                    new Adw.ActionRow({
                        title: _('Invoices not available'),
                        subtitle: markup(errorText(err)),
                    }),
                );
            });
    }

    /**
     * Pull the final number (or the replacement after a cancel) of each contract's last invoice from
     * the list just loaded. Best-effort: a failure leaves the contracts as they are, since the list
     * itself is already on screen.
     */
    private reconcileSchedules(entity: AppEntity, list: OutgoingInvoiceSummary[]): void {
        // The reconciliation is best-effort: a failure leaves the schedules as they are, since the
        // list itself is already on screen. The write is awaited before the follow-up read, so the
        // refill sees the reconciled schedules.
        void (async () => {
            try {
                const res = (await runAction(
                    'reconcile_recurring_invoices',
                    { entityId: entity.id, invoices: list },
                    { origin: 'desktop' },
                )) as { rewritten?: boolean };
                if (!res.rewritten || this.entity?.id !== entity.id) return;
                this.fillRecurring(loadRecurring(entity.id));
            } catch (err) {
                if (process.env.STEUER_APP_DEBUG) console.error(`[app] Vertrags-Abgleich fehlgeschlagen: ${err}`);
            }
        })();
    }

    /** Ledger history plus the pre-history `lastInvoice` marks; a read failure is logged, not shown. */
    private loadMailStatus(list: OutgoingInvoiceSummary[]): Map<string, InvoiceMailRecord> {
        if (!this.entity) return new Map();
        let status = new Map<string, InvoiceMailRecord>();
        try {
            status = loadEntityMailStatus(this.entity.id);
        } catch (err) {
            console.error(`[app] Versandstatus nicht lesbar: ${err}`);
        }
        try {
            return withLegacySent(status, loadRecurringInvoices(), this.entity.id, list);
        } catch (err) {
            console.error(`[app] Versandvermerke der Verträge nicht lesbar: ${err}`);
            return status;
        }
    }

    private fillInvoices(list: OutgoingInvoiceSummary[]): void {
        // Paid/cancelled invoices of the selected year, plus everything still unpaid of any year.
        this.allInvoices = selectInvoicesForYear(list, this.year, this.today);
        this.mailStatus = this.loadMailStatus(list);
        this.fillKpis();
        // Above the group, not in its header — see the comment on invoices_toolbar in the .blp.
        let child = this._invoices_toolbar.get_first_child();
        while (child) {
            const next = child.get_next_sibling();
            this._invoices_toolbar.remove(child);
            child = next;
        }
        this._invoices_toolbar.append(this.buildHeaderSuffix());
        this.renderInvoices();
    }

    /** Design: lead the view with a KPI-card row — open / overdue / paid totals. */
    private fillKpis(): void {
        let child = this._kpi_box.get_first_child();
        while (child) {
            const next = child.get_next_sibling();
            this._kpi_box.remove(child);
            child = next;
        }
        const sum = (pred: (d: DisplayInvoiceStatus) => boolean): { total: number; count: number } => {
            let total = 0;
            let count = 0;
            for (const inv of this.allInvoices) {
                if (!pred(this.dispStatus(inv))) continue;
                total += inv.total ?? 0;
                count += 1;
            }
            return { total, count };
        };
        const open = sum((d) => d === 'open' || d === 'overdue');
        const overdue = sum((d) => d === 'overdue');
        const paid = sum((d) => d === 'paid');
        this._kpi_box.append(
            new BhKpiReihe().fill([
                {
                    label: _p('invoice status', 'Open'),
                    value: eur(open.total),
                    sub: fmt(_n('{n} invoice', '{n} invoices', open.count), { n: open.count }),
                },
                {
                    label: _p('invoice status', 'Overdue'),
                    value: eur(overdue.total),
                    accent: overdue.total > 0 ? 'error' : undefined,
                    sub: fmt(_n('{n} invoice', '{n} invoices', overdue.count), { n: overdue.count }),
                },
                {
                    label: _p('invoice status', 'Paid'),
                    value: eur(paid.total),
                    accent: 'success',
                    sub: fmt(_n('{n} invoice', '{n} invoices', paid.count), { n: paid.count }),
                },
            ]),
        );
    }

    /**
     * What the content header offers on a phone — nothing until the back-end says a draft can be
     * created, which is why {@link reload} calls `headerActionsChanged` once it knows.
     */
    headerActions(): ViewAction[] {
        const actions: ViewAction[] = [];
        if (this.capabilities?.createForm) {
            actions.push({ label: _('New invoice'), primary: true, run: () => this.newInvoice() });
        }
        if (this.paperlessReady) {
            actions.push({
                label: _('Extract invoice fields'),
                iconName: 'document-edit-symbolic',
                run: () => this.extractOutgoingInvoiceFields(),
            });
        }
        return actions;
    }

    /** The invoices-group header suffix: the status filter + capability-gated action buttons. */
    private buildHeaderSuffix(): Gtk.Box {
        const box = new Gtk.Box({ spacing: 8, valign: Gtk.Align.CENTER });
        box.append(chipScroller(this.buildFilterToggle()));
        if (this.capabilities?.createForm) {
            const btn = new Gtk.Button({
                label: _('New invoice'),
                cssClasses: ['suggested-action'],
                valign: Gtk.Align.CENTER,
            });
            btn.connect('clicked', () => this.newInvoice());
            // The chips have the row to themselves on a phone; the button is in the header bar.
            box.append(hideOnPhone(wrapButtonLabel(btn)));
        }
        if (this.paperlessReady) {
            const extract = new Gtk.Button({
                label: _('Extract invoice fields'),
                iconName: 'document-edit-symbolic',
                valign: Gtk.Align.CENTER,
            });
            extract.add_css_class('flat');
            extract.set_tooltip_text(_('Extract invoice fields from outgoing invoices with AI'));
            extract.connect('clicked', () => this.extractOutgoingInvoiceFields());
            box.append(hideOnPhone(wrapButtonLabel(extract)));
        }
        return box;
    }

    /** Run AI extraction over outgoing invoices. */
    private async extractOutgoingInvoiceFields(): Promise<void> {
        const confirmed = await confirmDialog(this, {
            heading: _('Extract invoice fields?'),
            body: _(
                'The content of the matching outgoing invoices will be sent to the configured AI provider, and invoice fields of matching Paperless documents will be changed. Documents already processed keep their changes if you cancel.',
            ),
            confirmLabel: _p('button', 'Start'),
        });
        if (!confirmed) return;
        const config = loadPaperlessConfig();
        const documentTypeId = config.document_type_ids.outgoing_invoice;
        this.aiJobDialog.open(this, {
            title: _('Extract invoice fields'),
            loadingDescription: _('Reading invoice numbers, dates and amounts from the outgoing invoices …'),
            safeHint: _('Existing values are only overwritten when the AI returns a valid value.'),
            run: (signal) =>
                extractInvoiceFields(config, documentTypeId, { signal }).then((result) => ({
                    summary: aiJobSummaryLines(result),
                })),
        });
    }

    /** Open the create form; refresh the list on save. */
    private newInvoice(): void {
        if (!this.entity) return;
        const form = new BhRechnungFormDialog();
        form.open(this, this.entity, null, () => this.entity && this.loadInvoices(this.entity));
    }

    /**
     * Back to "Alle" — the status-filter empty state's way out. Activates the chip so the buttons
     * cannot disagree with the state, then renders unconditionally: an ALREADY-active toggle emits
     * no `toggled`, so relying on the signal would leave the list untouched.
     */
    private resetInvoiceFilter(): void {
        this.filterButtons[0]?.set_active(true);
        this.filter = 'all';
        this.renderInvoices();
    }

    /** Render the invoice rows for the active filter. */
    private renderInvoices(): void {
        this.invoices.clear();
        this.textPins.invoices.length = 0;
        const shown = this.allInvoices.filter((i) => this.filter === 'all' || this.dispStatus(i) === this.filter);
        this._invoices_group.set_description(fmt(_('{n} total'), { n: this.allInvoices.length }));
        if (shown.length === 0) {
            const filtered = this.filter !== 'all';
            this.invoices.add(
                filtered
                    ? emptyState({
                          icon: 'edit-find-symbolic',
                          title: _('Nothing in this status'),
                          description: _('No invoice has this status — another filter shows more.'),
                          action: { label: _('Show all'), run: () => this.resetInvoiceFilter() },
                      })
                    : emptyState({
                          icon: 'document-send-symbolic',
                          title: _('No invoices yet'),
                          description: _('Outgoing invoices are created here — as PDF and as e-invoice (XRechnung).'),
                          action: { label: _('Create invoice'), run: () => this.newInvoice() },
                      }),
            );
            return;
        }
        for (const inv of shown) this.invoices.add(this.invoiceRow(inv));
    }

    /**
     * A linked ToggleButton row acting as the status filter. The buttons share ONE group
     * (`set_group`) so they behave like radios — exactly one is active and clicking the active one
     * cannot deselect it (previously they toggled independently, so several could be lit at once).
     */
    private buildFilterToggle(): Gtk.Box {
        const box = new Gtk.Box({ cssClasses: ['linked'], valign: Gtk.Align.CENTER });
        const buttons: Gtk.ToggleButton[] = [];
        this.filterButtons = buttons;
        let group: Gtk.ToggleButton | null = null;
        for (const f of FILTERS) {
            const btn = new Gtk.ToggleButton({ label: f.label });
            btn.add_css_class('caption');
            if (group) btn.set_group(group);
            else group = btn;
            btn.connect('toggled', () => {
                if (!btn.get_active()) return; // ignore the paired deactivation of the previous button
                this.filter = f.key;
                this.renderInvoices();
            });
            box.append(btn);
            buttons.push(btn);
        }
        // Light up the current filter (grouped → this deactivates the others).
        const active = Math.max(
            0,
            FILTERS.findIndex((f) => f.key === this.filter),
        );
        buttons[active]?.set_active(true);
        return box;
    }

    private invoiceRow(inv: OutgoingInvoiceSummary): Adw.ActionRow {
        const disp = this.dispStatus(inv);
        const who = inv.customerName || inv.number || inv.clientId || _('Invoice');
        const sub = [
            inv.number ? fmt(_('No. {number}'), { number: inv.number }) : null,
            inv.issueDate ? fmt(_('issued {date}'), { date: deDate(inv.issueDate) }) : null,
            inv.dueDate ? fmt(_('due {date}'), { date: deDate(inv.dueDate) }) : null,
        ].filter(Boolean);
        const row = new Adw.ActionRow({ title: markup(who), subtitle: markup(sub.join(' · ')), activatable: true });
        // Amount, two badges and the chevron are a wide suffix block for a free-wrapping subtitle to
        // push over the edge — the same trap as the recurring rows above, see boundRowText().
        this.pinRowText('invoices', row);
        if (inv.total != null) row.add_suffix(amountLabel(eur(inv.total)));
        if (disp !== 'draft' && disp !== 'cancelled') {
            const mail = this.mailStatus.get(inv.id);
            if (mail?.result === 'sent') row.add_suffix(this.badge(_('sent'), 'success'));
            else if (mail) row.add_suffix(this.badge(_('Sending failed'), 'error'));
            // A back-end may send on its own without telling (Qonto): then "not sent" would be a guess.
            else if (!this.capabilities?.notes.sendLog) row.add_suffix(this.badge(_('not sent'), 'dim-label'));
        }
        row.add_suffix(this.badge(invoiceStatusLabel(disp), STATUS_CSS[disp]));
        row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic', cssClasses: ['dim-label'] }));
        row.connect('activated', () => this.openDetail(inv));
        return row;
    }

    /** Open the detail dialog for one invoice; refresh the list on any change. */
    private openDetail(inv: OutgoingInvoiceSummary): void {
        if (!this.entity || !this.capabilities) return;
        const dialog = new BhRechnungDetailDialog();
        dialog.onChanged = () => this.entity && this.loadInvoices(this.entity);
        dialog.open(this, this.entity, inv, this.capabilities);
    }

    private badge(label: string, css: string): Gtk.Label {
        return new Gtk.Label({ label, cssClasses: ['caption', css], valign: Gtk.Align.CENTER });
    }
}

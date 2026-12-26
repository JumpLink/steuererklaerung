/**
 * <BhRechnungenView> — the Rechnungen view.
 *
 * The recurring-invoice reminders (overdue · due-soon · upcoming) and the full list of issued invoices
 * from the entity's back-end. The recurring part is a synchronous local read (rendered at once); the
 * issued list is an outbound fetch (Qonto), loaded into its own group with its own loading and error row.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './rechnungen-view.blp?template';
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
import { eur } from '../../../core/lib/format.ts';
import { loadRecurringInvoices } from '../../../core/config/index.ts';
import { loadEntityMailStatus, withLegacySent } from '../../../core/actions/send-invoice-email.ts';
import type { InvoiceMailRecord } from '@steuererklaerung/store';
import { type DisplayInvoiceStatus, displayInvoiceStatus } from '../../../core/invoices/status.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { CreateRecurringResult } from '../../../core/actions/recurring-invoices.ts';
import { listSchedules } from '../../../core/actions/recurring-schedules.ts';
import type { RecurringInvoice } from '../../../core/config/schema/recurring.ts';
import { BhWiederkehrendDialog } from './wiederkehrend-dialog.ts';
import { GroupRows, LoadToken, loadIntoStack, markup } from './util.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { BhRechnungRow, type InvoiceSending } from './rechnung-row.ts';
import { BhWiederkehrendRow } from './wiederkehrend-row.ts';
import { BhRechnungDetailDialog } from './rechnung-detail-dialog.ts';
import { BhRechnungVersandDialog } from './rechnung-versand-dialog.ts';
import { BhRechnungFormDialog } from './rechnung-form-dialog.ts';
import { errorDialog } from './dialogs.ts';
import { showToast } from '../toast.ts';
import '../widgets/filter-chips.ts';
import type { BhFilterChips } from '../widgets/filter-chips.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { recurringSummaryParts } from '../widgets/phone-rules.ts';
import { headerActionsChanged } from '../widgets/header-actions.ts';
import { BhAiJobDialog } from '../widgets/ai-job-dialog.ts';
import { aiJobSummaryLines } from '../widgets/ai-job-summary.ts';
import type { ViewAction } from '../view.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { confirmDialog } from './dialogs.ts';
import { extractInvoiceFields } from '../../../core/actions/paperless/extract-invoice.ts';
import { loadPaperlessConfig } from '../../../core/config/index.ts';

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
    declare private _kpis: BhKpiReihe;
    declare private _recurring_group: Adw.PreferencesGroup;
    declare private _no_recurring: BhLeerHinweis;
    declare private _recurring_fold: Adw.ExpanderRow;
    declare private _invoices_toolbar: Gtk.Box;
    declare private _filters: BhFilterChips;
    declare private _invoices_actions: Gtk.Box;
    declare private _create: Gtk.Button;
    declare private _extract: Gtk.Button;
    declare private _invoices_group: Adw.PreferencesGroup;
    declare private _invoices_loading: Adw.ActionRow;
    declare private _invoices_failed: Adw.ActionRow;
    declare private _nothing_here: BhLeerHinweis;
    declare private _nothing_yet: BhLeerHinweis;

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
                    'kpis',
                    'recurring_group',
                    'no_recurring',
                    'recurring_fold',
                    'invoices_toolbar',
                    'filters',
                    'invoices_actions',
                    'create',
                    'extract',
                    'invoices_group',
                    'invoices_loading',
                    'invoices_failed',
                    'nothing_here',
                    'nothing_yet',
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
    private readonly folded: GroupRows;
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
    // Recomputed on read, not cached at construction, so a long-running session that crosses
    // midnight derives "überfällig" against the current day (matches rechnung-detail-dialog).
    private get today(): string {
        return new Date().toISOString().slice(0, 10);
    }

    /**
     * The rows on screen. Every fill makes new ones, and `current-breakpoint` fires only when the width
     * crosses 450 px, so the view tells its rows instead of each of them listening.
     */
    private recurringRows: BhWiederkehrendRow[] = [];
    private invoiceRows: BhRechnungRow[] = [];

    constructor() {
        super();
        this.recurring = new GroupRows(this._recurring_group);
        this.folded = new GroupRows(this._recurring_fold);
        this.invoices = new GroupRows(this._invoices_group);
        this._filters.fill(FILTERS, this.filter, (key) => {
            this.filter = key;
            this.renderInvoices();
        });
        // On a phone the chips have the row to themselves; the buttons are in the header bar.
        hideOnPhone(this._invoices_actions);
        // The window's width, not the pane's: the recurring block folds into one expander row on a
        // phone, and a desktop window with a narrow content pane must keep the group.
        onNarrow(this, (narrow) => {
            if (narrow === this.phone) return;
            this.phone = narrow;
            if (this.recurringEntries) this.fillRecurring(this.recurringEntries);
        });
        this._breakpoint_bin.connect('notify::current-breakpoint', () => {
            for (const row of [...this.recurringRows, ...this.invoiceRows]) row.setNarrow(this.narrow);
        });
    }

    private get narrow(): boolean {
        return this._breakpoint_bin.get_current_breakpoint() !== null;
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
        const total = entries.length;
        const overdue = entries.filter((e) => e.status === 'overdue').length;
        const soon = entries.filter((e) => e.status === 'due-soon').length;
        this.recurringRows = entries.map((e) => this.recurringRow(e));
        // On a phone the block is one row titled with its summary, so the page opens on the invoice
        // list instead of two draft buttons.
        const fold = this.phone && total > 0;
        this.recurring.fill(fold ? [] : this.recurringRows);
        this.folded.fill(fold ? this.recurringRows : []);
        this._recurring_fold.set_visible(fold);
        this._no_recurring.set_visible(total === 0);
        const summary = total
            ? fmt(_('{overdue} overdue · {soon} due soon · {total} total'), { overdue, soon, total })
            : _('none recorded');
        this._recurring_group.set_description(fold ? null : summary);
        const labels = {
            overdue: (n: number) => fmt(_('{n} overdue'), { n }),
            soon: (n: number) => fmt(_('{n} due soon'), { n }),
            total: (n: number) => fmt(_('{n} total'), { n }),
        };
        const parts = recurringSummaryParts(overdue, soon, total).map((p) => labels[p.kind](p.n));
        this._recurring_fold.set_title(markup(parts.join(' · ')));
        // Dev/testing hook: screenshot the expanded state of the recurring block without having to
        // synthesise a tap through the devtools control plane.
        if (process.env.STEUER_APP_EXPAND_RECURRING === '1') this._recurring_fold.set_expanded(true);
    }

    private _onNewSchedule(): void {
        this.editSchedule(null);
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

    private recurringRow(e: RecurringDueEntry): BhWiederkehrendRow {
        const row = new BhWiederkehrendRow(e, {
            draft: () => void this.createDraftFromRecurring(e, row),
            edit: () => this.editSchedule(e.id),
        });
        row.setNarrow(this.narrow);
        return row;
    }

    /**
     * Create a DRAFT invoice from a recurring schedule's template, then advance the schedule (the
     * same core path the CLI/web use). The write advanced the schedule and created a draft — not a
     * one-tap-reversible edit — so we confirm with a plain toast (draft number when the back-end
     * assigned one) and refresh both the reminders (rolled-forward due date) and the issued list.
     */
    private async createDraftFromRecurring(e: RecurringDueEntry, row: BhWiederkehrendRow): Promise<void> {
        if (!this.entity) return;
        row.setDrafting(true);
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
            // fillRecurring rebuilds the rows (this one included); safe — nothing touches it after.
            this.fillRecurring(loadRecurring(this.entity.id));
            this.loadInvoices(this.entity);
        } catch (err) {
            row.setDrafting(false);
            await errorDialog(this, _('Draft failed'), errorText(err));
        }
    }

    private loadInvoices(entity: AppEntity): void {
        this.showInvoices([]);
        this._invoices_loading.set_visible(true);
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
                    versand.openOver(this, entity, first, null);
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
                this.showInvoices([]);
                this._invoices_failed.set_visible(true);
                this._invoices_failed.set_subtitle(markup(errorText(err)));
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
        this._create.set_visible(Boolean(this.capabilities?.createForm));
        this._extract.set_visible(this.paperlessReady);
        this._invoices_toolbar.set_visible(true);
        this.renderInvoices();
    }

    /** Design: lead the view with a KPI-card row — open / overdue / paid totals. */
    private fillKpis(): void {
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
        const invoiceCount = (n: number): string => fmt(_n('{n} invoice', '{n} invoices', n), { n });
        this._kpis.fill([
            {
                label: _p('invoice status', 'Open'),
                value: eur(open.total),
                sub: invoiceCount(open.count),
            },
            {
                label: _p('invoice status', 'Overdue'),
                value: eur(overdue.total),
                accent: overdue.total > 0 ? 'error' : undefined,
                sub: invoiceCount(overdue.count),
            },
            {
                label: _p('invoice status', 'Paid'),
                value: eur(paid.total),
                accent: 'success',
                sub: invoiceCount(paid.count),
            },
        ]);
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

    private _onExtract(): void {
        void this.extractOutgoingInvoiceFields();
    }

    private _onNewInvoice(): void {
        this.newInvoice();
    }

    private _onShowAll(): void {
        this._filters.select('all');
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
        this.aiJobDialog.openOver(this, {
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
        form.openOver(this, this.entity, null, () => this.entity && this.loadInvoices(this.entity));
    }

    /** Render the invoice rows for the active filter. */
    private renderInvoices(): void {
        const shown = this.allInvoices.filter((i) => this.filter === 'all' || this.dispStatus(i) === this.filter);
        this._invoices_group.set_description(fmt(_('{n} total'), { n: this.allInvoices.length }));
        this.showInvoices(shown);
        this._nothing_here.set_visible(shown.length === 0 && this.filter !== 'all');
        this._nothing_yet.set_visible(shown.length === 0 && this.filter === 'all');
    }

    private showInvoices(list: OutgoingInvoiceSummary[]): void {
        for (const row of [this._invoices_loading, this._invoices_failed, this._nothing_here, this._nothing_yet])
            row.set_visible(false);
        this.invoiceRows = list.map((inv) => {
            const status = this.dispStatus(inv);
            const row = new BhRechnungRow(inv, status, this.sending(inv, status), () => this.openDetail(inv));
            row.setNarrow(this.narrow);
            return row;
        });
        this.invoices.fill(this.invoiceRows);
    }

    /** What is known about sending an invoice; null where it does not matter or cannot be told. */
    private sending(inv: OutgoingInvoiceSummary, status: DisplayInvoiceStatus): InvoiceSending | null {
        if (status === 'draft' || status === 'cancelled') return null;
        const mail = this.mailStatus.get(inv.id);
        if (mail) return mail.result === 'sent' ? 'sent' : 'failed';
        // A back-end may send on its own without telling (Qonto): then "not sent" would be a guess.
        return this.capabilities?.notes.sendLog ? null : 'none';
    }

    /** Open the detail dialog for one invoice; refresh the list on any change. */
    private openDetail(inv: OutgoingInvoiceSummary): void {
        if (!this.entity || !this.capabilities) return;
        const dialog = new BhRechnungDetailDialog();
        dialog.onChanged = () => this.entity && this.loadInvoices(this.entity);
        dialog.openOver(this, this.entity, inv, this.capabilities);
    }
}

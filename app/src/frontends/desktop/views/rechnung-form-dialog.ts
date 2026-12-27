/**
 * <BhRechnungFormDialog> — create / edit an outgoing DRAFT invoice (self back-end), the native
 * counterpart to the web <bh-invoice-form>. An Adw.Dialog with a customer picker, header dates and
 * a list of line items (rechnung-position-row.ts, added and removed at run time), plus a live
 * Netto/USt/Brutto row. Uses the shared invoices/form.ts helpers so the preview matches what the
 * back-end freezes.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type {
    Contact,
    CreateInvoiceInput,
    InvoiceForm,
    OutgoingInvoiceDetail,
} from '../../../core/presenters/rechnungen.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { vorschlagProjekt } from '../../../core/projects/labels.ts';
import type { TimeGrouping } from '../../../core/actions/time-invoice.ts';
import { formatDuration } from '../../../core/time/duration.ts';
import type { Project } from '../../../core/config/index.ts';
import type { AppEntity } from '../entities.ts';
import { contactDisplayName } from '@steuererklaerung/store/model';
import { computeFormTotals, emptyItem, type InvoiceItemDraft, validateFormDraft } from '../../../core/invoices/form.ts';
import { num2 } from '../../../core/lib/format.ts';
import { errorDialog } from './dialogs.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { BhWahlRow } from './wahl-row.ts';
import Template from './rechnung-form-dialog.blp?template';
import { LoadToken } from './util.ts';
import { BhRechnungPositionRow, VAT_OPTIONS } from './rechnung-position-row.ts';

function addDays(iso: string, days: number): string {
    const d = new Date(`${iso}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return iso;
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/** Whole days between two YYYY-MM-DD dates, or null if either is missing/unparseable. */
function daysBetween(from: string | null, to: string | null): number | null {
    if (!from || !to) return null;
    const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;
    return Math.round((b - a) / 86_400_000);
}

export class BhRechnungFormDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungFormDialog',
                Template,
                InternalChildren: [
                    'customer',
                    'project',
                    'time_group',
                    'time_rate',
                    'time_vat',
                    'time_grouping',
                    'time_insert',
                    'issue_date',
                    'term',
                    'service_from',
                    'service_until',
                    'items_group',
                    'totals',
                    'save_button',
                ],
            },
            this,
        );
    }

    declare private _customer: Adw.ComboRow;
    declare private _project: Adw.ComboRow;
    declare private _time_group: Adw.PreferencesGroup;
    declare private _time_rate: Adw.EntryRow;
    declare private _time_vat: Adw.ComboRow;
    declare private _time_grouping: Adw.ComboRow;
    declare private _time_insert: Adw.ButtonRow;
    declare private _issue_date: Adw.EntryRow;
    declare private _term: Adw.EntryRow;
    declare private _service_from: Adw.EntryRow;
    declare private _service_until: Adw.EntryRow;
    declare private _items_group: Adw.PreferencesGroup;
    declare private _totals: Adw.ActionRow;
    declare private _save_button: Adw.ButtonRow;

    private entity!: AppEntity;
    private customers: Contact[] = [];
    private editId: string | null = null;
    /** The invoice being edited — its non-form fields (header/footer/terms/iban/…) survive a save. */
    private existing: OutgoingInvoiceDetail | null = null;
    private onSaved: (() => void) | null = null;
    private readonly items: BhRechnungPositionRow[] = [];

    private projects: Project[] = [];
    private projectTouched = false;
    private readonly timeToken = new LoadToken();
    private timeRows: { entryId: string; row: BhWahlRow }[] = [];
    private timeItems: BhRechnungPositionRow[] = [];
    /** Entries inserted as lines: reserved with the draft, billed only on finalize. */
    private timeEntryIds: string[] | undefined;

    async openOver(
        parent: Gtk.Widget,
        entity: AppEntity,
        existing: OutgoingInvoiceDetail | null,
        onSaved: () => void,
    ): Promise<void> {
        this.entity = entity;
        this.editId = existing?.id ?? null;
        this.existing = existing;
        this.onSaved = onSaved;
        this.set_title(existing ? _('Edit invoice') : _('New invoice'));
        try {
            const form = await reads.invoiceForm(entity.id, this.editId);
            this.fillCustomers(form, existing);
            this.fillProjects(form, existing);
            this.fillDetails(existing);
            this.fillItems(existing);
            await this.refreshTimeGroup();
            this.present(parent);
        } catch (err) {
            await errorDialog(parent, _('The invoice form could not be loaded'), errorText(err));
        }
    }

    private fillCustomers({ customers }: InvoiceForm, existing: OutgoingInvoiceDetail | null): void {
        this.customers = customers;
        this._customer.set_model(Gtk.StringList.new(this.customers.map((c) => contactDisplayName(c))));
        const current = this.customers.findIndex((c) => c.id === existing?.contactId);
        if (current >= 0) this._customer.set_selected(current);
        if (this.customers.length === 0)
            this._customer.set_subtitle(_('No customer yet — create one under Contacts first.'));
    }

    private fillProjects({ projects, projectId }: InvoiceForm, existing: OutgoingInvoiceDetail | null): void {
        this.projects = projects;
        this._project.set_model(Gtk.StringList.new([_('No project'), ...this.projects.map((p) => p.name)]));
        const assignedIdx = this.projects.findIndex((p) => p.id === projectId);
        if (assignedIdx >= 0) this._project.set_selected(assignedIdx + 1);
        else if (!existing) this.proposeProject();
        this._project.connect('notify::selected', () => {
            this.projectTouched = true;
            this.refreshTimeGroup().catch((err: unknown) =>
                errorDialog(this, _('Import time entries'), errorText(err)),
            );
        });
        this._customer.connect('notify::selected', () => {
            if (!this.projectTouched && !existing) this.proposeProject();
        });
    }

    private fillDetails(existing: OutgoingInvoiceDetail | null): void {
        this._issue_date.set_text(existing?.issueDate ?? new Date().toISOString().slice(0, 10));
        // On edit, derive the term from the existing dates so re-saving keeps the same due date.
        const termDays = daysBetween(existing?.issueDate ?? null, existing?.dueDate ?? null) ?? 14;
        this._term.set_text(String(termDays));
        this._service_from.set_text(existing?.performanceStart ?? '');
        this._service_until.set_text(existing?.performanceEnd ?? '');
    }

    private fillItems(existing: OutgoingInvoiceDetail | null): void {
        const seed: InvoiceItemDraft[] = existing?.items.length
            ? existing.items.map((it) => ({
                  title: it.title,
                  description: it.description ?? '',
                  quantity: String(it.quantity),
                  unit: it.unit ?? '',
                  unitPrice: String(it.unitPrice),
                  vatRate: String(Math.round(it.vatRate * 100)),
              }))
            : [emptyItem()];
        for (const it of seed) this.addItem(it);
    }

    private _onAddItem(): void {
        this.addItem(emptyItem());
    }

    private addItem(item: InvoiceItemDraft): BhRechnungPositionRow {
        const row = new BhRechnungPositionRow();
        row.item = item;
        row.onChanged = () => this.updateTotals();
        row.onRemove = () => this.removeItem(row);
        this.items.push(row);
        this._items_group.add(row);
        this.updateTotals();
        return row;
    }

    private removeItem(row: BhRechnungPositionRow): void {
        const i = this.items.indexOf(row);
        if (i < 0) return;
        this.items.splice(i, 1);
        this._items_group.remove(row);
        this.updateTotals();
    }

    private selectedProject(): Project | null {
        return this.projects[this._project.get_selected() - 1] ?? null;
    }

    /** Preselect the customer's only project — shown in the row for the person to confirm, never applied silently. */
    private proposeProject(): void {
        const contactId = this.customers[this._customer.get_selected()]?.id;
        const id = vorschlagProjekt(this.projects, contactId);
        const idx = this.projects.findIndex((p) => p.id === id);
        this._project.set_selected(idx >= 0 ? idx + 1 : 0);
        this._project.set_subtitle(idx >= 0 ? _('Suggestion: this customer’s only project — please confirm.') : '');
        this.projectTouched = false;
    }

    /** Offer the open entries of the chosen project, above the rate and the grouping they are billed with. */
    private async refreshTimeGroup(): Promise<void> {
        const token = this.timeToken.next();
        const settings = [this._time_rate, this._time_vat, this._time_grouping, this._time_insert];
        for (const { row } of this.timeRows) this._time_group.remove(row);
        this.timeRows = [];
        const project = this.selectedProject();
        this._time_group.set_visible(!!project);
        if (!project) return;
        const open = await reads.openProjectTime(this.entity.id, project.id, this.editId ?? undefined);
        if (token !== this.timeToken.current) return; // another project was chosen meanwhile
        this._time_group.set_description(
            open.length === 0
                ? _('This project has no open time entries.')
                : _(
                      'Open time entries of the project become line items. They count as billed only once the invoice is finalized.',
                  ),
        );
        // Out and in again: a group only appends, and the entries belong above.
        for (const w of settings) {
            this._time_group.remove(w);
            w.set_visible(open.length > 0);
        }
        this._time_rate.set_text('');
        this._time_vat.set_selected(0);
        this._time_grouping.set_selected(0);
        for (const e of open) {
            const row = new BhWahlRow(
                e.description?.trim() || project.name,
                `${e.startedAt.slice(0, 10)} · ${formatDuration(e.durationSeconds ?? 0)}`,
                true,
            );
            this._time_group.add(row);
            this.timeRows.push({ entryId: e.id, row });
        }
        for (const w of settings) this._time_group.add(w);
    }

    private async _onInsertTime(): Promise<void> {
        const project = this.selectedProject();
        if (!project) return;
        try {
            const rate = Number((this._time_rate.get_text() ?? '').replace(',', '.'));
            const grouping: TimeGrouping = this._time_grouping.get_selected() === 1 ? 'gesamt' : 'task';
            const chosen = this.timeRows.filter((r) => r.row.chosen).map((r) => r.entryId);
            const wanted = { id: project.id, name: project.name };
            const built = await reads.projectTimeDraft(this.entity.id, wanted, {
                grouping,
                hourlyRate: rate,
                vatRate: Number(VAT_OPTIONS[this._time_vat.get_selected()] ?? '19') / 100,
                entryIds: chosen,
                exceptInvoiceId: this.editId ?? undefined,
            });
            // Replace earlier time lines, so inserting twice never doubles the hours.
            for (const row of this.timeItems) this.removeItem(row);
            this.timeItems = built.lines.map((line) =>
                this.addItem({
                    title: line.title,
                    description: line.description,
                    quantity: String(line.quantity),
                    unit: line.unit,
                    unitPrice: String(line.unitPriceNet),
                    vatRate: String(Math.round(line.vatRate * 100)),
                }),
            );
            if (!this._service_from.get_text()) this._service_from.set_text(built.performanceStart);
            if (!this._service_until.get_text()) this._service_until.set_text(built.performanceEnd);
            this.timeEntryIds = built.entryIds;
            this.updateTotals();
            showToast(
                fmt(
                    _n(
                        '{n} time entry inserted — billed only once finalized',
                        '{n} time entries inserted — billed only once finalized',
                        built.entryIds.length,
                    ),
                    { n: built.entryIds.length },
                ),
            );
        } catch (err) {
            await errorDialog(this, _('Import time entries'), errorText(err));
        }
    }

    private updateTotals(): void {
        const t = computeFormTotals(this.items.map((row) => row.item));
        this._totals.set_subtitle(
            fmt(_('Net {net} € · VAT {vat} € · Gross {gross} €'), {
                net: num2(t.net),
                vat: num2(t.vat),
                gross: num2(t.gross),
            }),
        );
    }

    private async _onSave(): Promise<void> {
        const contactId = this.customers[this._customer.get_selected()]?.id ?? '';
        const issueDate = this._issue_date.get_text() ?? '';
        const items = this.items.map((row) => row.item);
        const problems = validateFormDraft({ contactId, issueDate, items });
        if (problems.length) {
            await errorDialog(this, _('Please check'), problems.join('\n'));
            return;
        }
        const termDays = Number(this._term.get_text()) || 14;
        const prev = this.existing; // carry the fields the form does not expose (edit must not null them)
        const input: CreateInvoiceInput = {
            contactId,
            issueDate,
            dueDate: addDays(issueDate, termDays),
            currency: 'EUR',
            // No IBAN/header/footer/terms/buyerReference fields in the form — preserve the draft's
            // (esp. the §20-UStG footer from the recurring path) instead of nulling them on edit.
            iban: prev?.iban ?? '', // empty → the self back-end resolves it from the entity config
            performanceStart: this._service_from.get_text() || undefined,
            performanceEnd: this._service_until.get_text() || undefined,
            ...(prev?.header ? { header: prev.header } : {}),
            ...(prev?.footer ? { footer: prev.footer } : {}),
            ...(prev?.termsAndConditions ? { termsAndConditions: prev.termsAndConditions } : {}),
            ...(prev?.buyerReference ? { buyerReference: prev.buyerReference } : {}),
            items: items.map((it) => ({
                title: it.title,
                ...(it.description ? { description: it.description } : {}),
                quantity: it.quantity,
                ...(it.unit ? { unit: it.unit } : {}),
                unit_price: it.unitPrice,
                vat_rate: it.vatRate,
            })),
        };
        this._save_button.set_sensitive(false);
        this._save_button.set_title(_('Saving …'));
        try {
            await runAction(
                'save_outgoing_invoice_draft',
                {
                    entityId: this.entity.id,
                    input,
                    id: this.editId ?? undefined,
                    projectId: this.selectedProject()?.id ?? null,
                    timeEntryIds: this.timeEntryIds,
                },
                { origin: 'desktop' },
            );
            this.close();
            showToast(_('Draft saved'));
            this.onSaved?.();
        } catch (err) {
            this._save_button.set_sensitive(true);
            this._save_button.set_title(_('Save draft'));
            await errorDialog(this, _('Saving failed'), errorText(err));
        }
    }
}

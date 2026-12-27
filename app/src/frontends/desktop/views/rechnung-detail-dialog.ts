/**
 * <BhRechnungDetailDialog> — one outgoing invoice: its lines, amounts and dates, its payment, and what the
 * back-end lets a person do with it ({@link InvoiceCapabilities}). When the details cannot be loaded it shows
 * what the list knows.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { mayRun } from '../../../core/config/abilities.ts';
import { displayInvoiceStatus, invoiceStatusLabel, normalizeInvoiceStatus } from '../../../core/invoices/status.ts';
import { deDate, eur, pct } from '../../../core/lib/format.ts';
import type {
    InvoiceCapabilities,
    OutgoingInvoiceDetail,
    OutgoingInvoiceSummary,
} from '../../../core/presenters/rechnungen.ts';
import { cancelInvoice, deleteInvoiceDraft, finalizeInvoice } from '../data/outgoing-invoices.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { phoneDialogScroller, phoneSizeDialog } from '../widgets/responsive.ts';
import { BhAmountRow } from './amount-row.ts';
import { confirmDialog, errorDialog, type ConfirmOptions } from './dialogs.ts';
import './doppelzahlung-box.ts';
import type { BhDoppelzahlungBox } from './doppelzahlung-box.ts';
import './mailverlauf-group.ts';
import type { BhMailverlaufGroup } from './mailverlauf-group.ts';
import { BhRechnungBezahltDialog } from './rechnung-bezahlt-dialog.ts';
import { openInvoicePdf, openUri, saveInvoiceXml } from './rechnung-dateien.ts';
import Template from './rechnung-detail-dialog.blp?template';
import { BhRechnungFormDialog } from './rechnung-form-dialog.ts';
import './rechnung-projekt-group.ts';
import type { BhRechnungProjektGroup } from './rechnung-projekt-group.ts';
import { BhRechnungVersandDialog } from './rechnung-versand-dialog.ts';
import { markup } from './util.ts';
import { BhWertRow } from './wert-row.ts';

const CHILDREN = [
    'window_title',
    'stack',
    'scroller',
    'double_payment',
    'overview',
    'overview_date',
    'overview_due',
    'overview_amount',
    'items',
    'amounts',
    'net',
    'gross',
    'dates',
    'issued',
    'due',
    'period',
    'recipient',
    'project',
    'settled',
    'paid_on',
    'paid_by',
    'cancels',
    'cancelled_by',
    'mails',
    'edit',
    'finalize',
    'delete_draft',
    'mark_paid',
    'cancel',
    'open_pdf',
    'save_pdf',
    'send',
    'open_hosted',
    'save_xml',
];

export class BhRechnungDetailDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhRechnungDetailDialog', Template, InternalChildren: CHILDREN }, this);
    }

    declare private _window_title: Adw.WindowTitle;
    declare private _stack: Gtk.Stack;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _double_payment: BhDoppelzahlungBox;
    declare private _overview: Adw.PreferencesGroup;
    declare private _overview_date: BhWertRow;
    declare private _overview_due: BhWertRow;
    declare private _overview_amount: BhWertRow;
    declare private _items: Adw.PreferencesGroup;
    declare private _amounts: Adw.PreferencesGroup;
    declare private _net: BhWertRow;
    declare private _gross: BhAmountRow;
    declare private _dates: Adw.PreferencesGroup;
    declare private _issued: BhWertRow;
    declare private _due: BhWertRow;
    declare private _period: BhWertRow;
    declare private _recipient: BhWertRow;
    declare private _project: BhRechnungProjektGroup;
    declare private _settled: Adw.PreferencesGroup;
    declare private _paid_on: BhWertRow;
    declare private _paid_by: BhWertRow;
    declare private _cancels: BhWertRow;
    declare private _cancelled_by: BhWertRow;
    declare private _mails: BhMailverlaufGroup;
    declare private _edit: Adw.ButtonRow;
    declare private _finalize: Adw.ButtonRow;
    declare private _delete_draft: Adw.ButtonRow;
    declare private _mark_paid: Adw.ButtonRow;
    declare private _cancel: Adw.ButtonRow;
    declare private _open_pdf: Adw.ButtonRow;
    declare private _save_pdf: Adw.ButtonRow;
    declare private _send: Adw.ButtonRow;
    declare private _open_hosted: Adw.ButtonRow;
    declare private _save_xml: Adw.ButtonRow;

    /** The invoice was changed, so the caller loads its list again. */
    onChanged: (() => void) | null = null;

    private entity!: AppEntity;
    private invoice!: OutgoingInvoiceSummary;
    private caps!: InvoiceCapabilities;
    private view!: Gtk.Widget;
    private detail: OutgoingInvoiceDetail | null = null;

    openOver(parent: Gtk.Widget, entity: AppEntity, invoice: OutgoingInvoiceSummary, caps: InvoiceCapabilities): void {
        this.entity = entity;
        this.invoice = invoice;
        this.caps = caps;
        this.view = parent;
        this.showTitle();
        phoneSizeDialog(this, 640, parent);
        phoneDialogScroller(this._scroller, parent);
        this.present(parent);
        void this.loadDetail();
    }

    private showTitle(): void {
        const { number, status, dueDate, customerName } = this.invoice;
        const shown = displayInvoiceStatus(status, dueDate, new Date().toISOString().slice(0, 10));
        const parts = [number && fmt(_('No. {number}'), { number }), invoiceStatusLabel(shown)];
        this._window_title.set_title(customerName || number || _('Invoice'));
        this._window_title.set_subtitle(parts.filter(Boolean).join(' · '));
    }

    private async loadDetail(): Promise<void> {
        // Offline or a failed request: what the list already knows is better than an error page.
        this.detail = await reads.invoiceDetail(this.entity.id, this.invoice.id).catch(() => null);
        if (this.detail) this.showDetail(this.detail);
        else this.showSummary();
        const changed = (): void => this.onChanged?.();
        this._double_payment.load(this.entity.id, this.invoice.id, this.view, changed);
        if (this.detail && this.detail.kind !== 'storno') {
            await this._project.load(this.entity.id, this.detail.id, this.view, changed);
        }
        await this.showMails();
        this.showActions(this.detail?.status ?? this.invoice.status);
        this._stack.set_visible_child_name('content');
    }

    // ── What it says ──────────────────────────────────────────────────────────────────────────────

    private showSummary(): void {
        const { issueDate, dueDate, total } = this.invoice;
        this._overview.set_visible(true);
        this._overview_date.value = deDate(issueDate);
        this._overview_due.value = dueDate && deDate(dueDate);
        this._overview_amount.value = total == null ? null : eur(total);
    }

    private showDetail(detail: OutgoingInvoiceDetail): void {
        for (const group of [this._items, this._amounts, this._dates]) group.set_visible(true);
        this.showItems(detail.items);
        this.showAmounts(detail.totals);

        const { performanceStart: from, performanceEnd: to } = detail;
        this._issued.value = deDate(detail.issueDate);
        this._due.value = detail.dueDate && deDate(detail.dueDate);
        this._period.value = from && to ? `${deDate(from)} – ${deDate(to)}` : null;
        this._recipient.value = detail.recipient?.name;

        this._settled.set_title(markup(_('Payment & cancellation')));
        this._settled.set_visible(Boolean(detail.paidOn || detail.cancelsId || detail.cancelledById));
        this._paid_on.value = detail.paidOn && deDate(detail.paidOn);
        this._paid_by.value = detail.paidTxId;
        this._cancels.value = detail.cancelsId;
        this._cancelled_by.value = detail.cancelledById;
    }

    private showItems(items: OutgoingInvoiceDetail['items']): void {
        items.forEach(({ title, quantity, unit, unitPrice, vatRate, net }, i) => {
            const count = [quantity.toLocaleString('de-DE'), unit].filter(Boolean).join(' ');
            const vat = fmt(_('VAT {rate}'), { rate: pct(vatRate) });
            const words = { title: `${i + 1}. ${title}`, subtitle: `${count} × ${eur(unitPrice)} · ${vat}` };
            this._items.add(new BhAmountRow().fill(words, eur(net)));
        });
    }

    private showAmounts({ net, gross, byRate }: OutgoingInvoiceDetail['totals']): void {
        this._net.value = eur(net);
        this._amounts.remove(this._gross);
        for (const { rate, vat } of byRate) {
            const row = new BhWertRow({ title: fmt(_('VAT {rate}'), { rate: pct(rate) }) });
            row.value = eur(vat);
            this._amounts.add(row);
        }
        this._amounts.add(this._gross);
        this._gross.fill({}, eur(gross), 'heading');
    }

    private async showMails(): Promise<void> {
        await this._mails.load(this.entity.id, this.invoice, this.caps.notes.sendLog);
    }

    // ── What can be done with it ──────────────────────────────────────────────────────────────────

    private showActions(status: string): void {
        const { caps } = this;
        const draft = status === 'draft';
        const state = normalizeInvoiceStatus(status);
        this._edit.set_visible(draft && caps.editDraft);
        this._finalize.set_visible(draft && caps.finalize);
        this._delete_draft.set_visible(draft && caps.deleteDraft);
        this._mark_paid.set_visible(state === 'open' && caps.markPaid);
        this._cancel.set_visible(caps.cancelStorno && (state === 'open' || (state === 'paid' && caps.cancelPaid)));
        this._open_pdf.set_visible(!draft && caps.pdf === 'local');
        this._save_pdf.set_visible(!draft && caps.pdf === 'local');
        this._send.set_visible(!draft && caps.pdf != null && mayRun('record_invoice_sent'));
        this._open_hosted.set_visible(caps.pdf === 'hosted' && Boolean(this.invoice.url));
        this._save_xml.set_visible(!draft && caps.xml);
    }

    private readonly finished = (): void => {
        this.onChanged?.();
        this.close();
    };

    private _onEdit(): void {
        if (this.detail) void new BhRechnungFormDialog().openOver(this.view, this.entity, this.detail, this.finished);
    }

    private _onPaid(): void {
        new BhRechnungBezahltDialog(this.entity.id, this.invoice.id, this.finished).openOver(this.view);
    }

    /** Nothing is sent from here: the dialog shows the mail and asks. */
    private _onSend(): void {
        const dialog = new BhRechnungVersandDialog();
        dialog.onSent = () => {
            void this.showMails();
            this.onChanged?.();
        };
        void dialog.openOver(this.view, this.entity, this.invoice, this.detail);
    }

    private _onFinalize(): void {
        void this.confirmed(
            {
                heading: _('Finalize invoice?'),
                body: _(
                    'The invoice gets a sequential number and can no longer be edited afterwards. This step cannot be undone.',
                ),
                confirmLabel: _('Finalize'),
            },
            () => finalizeInvoice(this.entity.id, this.invoice.id),
            { done: _('Invoice finalized'), failed: _('Finalizing failed') },
        );
    }

    private _onDelete(): void {
        void this.confirmed(
            {
                heading: _('Delete draft?'),
                body: _('The invoice draft is removed permanently.'),
                confirmLabel: _('Delete'),
                destructive: true,
            },
            () => deleteInvoiceDraft(this.entity.id, this.invoice.id),
            { done: _('Draft deleted'), failed: _('Deleting failed') },
        );
    }

    private _onCancel(): void {
        void this.confirmed(
            {
                heading: _('Cancel invoice?'),
                body: _(
                    'A cancellation invoice is created; the invoice then counts as voided. This step cannot be undone.',
                ),
                confirmLabel: _('Cancel invoice'),
                destructive: true,
            },
            () => cancelInvoice(this.entity.id, this.invoice.id, {}),
            { done: _('Cancellation invoice created'), failed: _('Cancelling failed') },
        );
    }

    /** A step that cannot be taken back: ask, do it, and leave the invoice. */
    private async confirmed(
        question: ConfirmOptions,
        act: () => Promise<unknown>,
        words: { done: string; failed: string },
    ): Promise<void> {
        if (!(await confirmDialog(this, question))) return;
        try {
            await act();
            showToast(words.done);
            this.finished();
        } catch (err) {
            await errorDialog(this, words.failed, errorText(err));
        }
    }

    private _onOpenPdf(): void {
        void openInvoicePdf(this, { entityId: this.entity.id, id: this.invoice.id }, 'open');
    }

    private _onSavePdf(): void {
        void openInvoicePdf(this, { entityId: this.entity.id, id: this.invoice.id }, 'save');
    }

    private _onSaveXml(): void {
        void saveInvoiceXml(this, { entityId: this.entity.id, id: this.invoice.id });
    }

    private _onOpenHosted(): void {
        if (this.invoice.url) openUri(this, this.invoice.url);
    }
}

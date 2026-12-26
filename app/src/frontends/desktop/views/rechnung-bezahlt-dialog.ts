/** <BhRechnungBezahltDialog> — say that an invoice was paid: when, and maybe by which booking. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import { loadPaymentCandidates } from '../../../core/presenters/rechnungen.ts';
import { markInvoicePaid } from '../data/outgoing-invoices.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { errorDialog } from './dialogs.ts';
import Template from './rechnung-bezahlt-dialog.blp?template';

const today = (): string => new Date().toISOString().slice(0, 10);

export class BhRechnungBezahltDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungBezahltDialog',
                Template,
                InternalChildren: ['date', 'transaction', 'transactions'],
            },
            this,
        );
    }

    declare private _date: Adw.EntryRow;
    declare private _transaction: Adw.ComboRow;
    declare private _transactions: Gtk.StringList;

    /** The bookings that fit, in the order of the choice; its first entry is "without link". */
    private bookingIds: string[] = [];

    constructor(
        private readonly entityId: string,
        private readonly invoiceId: string,
        private readonly onPaid: () => void,
    ) {
        super();
        this._date.set_text(today());
    }

    openOver(parent: Gtk.Widget): void {
        phoneSizeDialog(this, 480, parent);
        this.present(parent);
        void this.loadBookings();
    }

    private async loadBookings(): Promise<void> {
        try {
            const bookings = await loadPaymentCandidates(this.entityId, this.invoiceId);
            const words = bookings.map(({ bookingDate, amount, counterparty, accountKey }) =>
                [deDate(bookingDate), eur(amount), counterparty || accountKey].join(' · '),
            );
            this._transactions.splice(1, 0, words);
            this.bookingIds = bookings.map((booking) => booking.txId);
        } catch {
            // The invoice can still be booked without a link.
        }
    }

    private async _onConfirm(): Promise<void> {
        const paidAt = this._date.get_text() || today();
        const txId = this.bookingIds[this._transaction.get_selected() - 1];
        try {
            await markInvoicePaid(this.entityId, this.invoiceId, { paidAt, txId });
            this.close();
            showToast(_('Invoice marked as paid'));
            this.onPaid();
        } catch (err) {
            await errorDialog(this, _('Failed'), errorText(err));
        }
    }
}

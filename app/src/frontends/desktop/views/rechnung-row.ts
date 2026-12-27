/** <BhRechnungRow> — one issued invoice: who, when, how much, whether it was sent and where it stands. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { type DisplayInvoiceStatus, invoiceStatusLabel } from '../../../core/invoices/status.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type { OutgoingInvoiceSummary } from '../../../core/presenters/rechnungen.ts';
import { _, fmt } from '../i18n.ts';
import { phoneSubtitleLines } from '../widgets/phone-rules.ts';
import { boundRowText } from '../widgets/responsive.ts';
import Template from './rechnung-row.blp?template';

export type InvoiceSending = 'sent' | 'failed' | 'none';

const STATUS_CSS: Record<DisplayInvoiceStatus, string> = {
    draft: 'dim-label',
    open: 'warning',
    overdue: 'error',
    paid: 'success',
    cancelled: 'dim-label',
};

const SENDING_CSS: Record<InvoiceSending, string> = { sent: 'success', failed: 'error', none: 'dim-label' };

function sendingLabel(sending: InvoiceSending): string {
    if (sending === 'sent') return _('sent');
    return sending === 'failed' ? _('Sending failed') : _('not sent');
}

export class BhRechnungRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhRechnungRow', Template, InternalChildren: ['amount', 'sending', 'status'] },
            this,
        );
    }

    declare private _amount: Gtk.Label;
    declare private _sending: Gtk.Label;
    declare private _status: Gtk.Label;
    /** Tell the row whether the view is narrow; see {@link boundRowText}. */
    readonly setNarrow: (narrow: boolean) => void;

    constructor(
        inv: OutgoingInvoiceSummary,
        status: DisplayInvoiceStatus,
        sending: InvoiceSending | null,
        open: () => void,
    ) {
        super();
        this.set_title(inv.customerName || inv.number || inv.clientId || _('Invoice'));
        this.set_subtitle(
            [
                inv.number ? fmt(_('No. {number}'), { number: inv.number }) : null,
                inv.issueDate ? fmt(_('issued {date}'), { date: deDate(inv.issueDate) }) : null,
                inv.dueDate ? fmt(_('due {date}'), { date: deDate(inv.dueDate) }) : null,
            ]
                .filter(Boolean)
                .join(' · '),
        );
        this._amount.set_visible(inv.total != null);
        this._amount.set_label(eur(inv.total ?? 0));
        this._sending.set_visible(sending != null);
        if (sending) {
            this._sending.set_label(sendingLabel(sending));
            this._sending.add_css_class(SENDING_CSS[sending]);
        }
        this._status.set_label(invoiceStatusLabel(status));
        this._status.add_css_class(STATUS_CSS[status]);
        this.setNarrow = boundRowText(this, { narrowSubtitleLines: phoneSubtitleLines(true) });
        this.connect('activated', open);
    }
}

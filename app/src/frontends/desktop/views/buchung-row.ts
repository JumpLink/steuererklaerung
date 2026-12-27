/** <BhBuchungRow> — one booking: who, when, what for, and its amount. It opens the booking, or is marked. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { UNKLASSIFIZIERT } from '../../../core/elster/euer-classify.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type { EnrichedTxRow } from '../../../core/presenters/buchungen.ts';
import { _, fmt } from '../i18n.ts';
import Template from './buchung-row.blp?template';

/** The audit-relevant Beleg gap: a Vorsteuer-bearing expense with no linked receipt. */
export const isOhneBeleg = (r: EnrichedTxRow): boolean => r.kind === 'expense' && Math.abs(r.vat) > 0.005 && !r.receipt;

export interface BuchungActions {
    open: () => void;
    /** Given while bookings are being marked; the row then toggles instead of opening. */
    mark?: { marked: boolean; toggle: (on: boolean) => void };
}

const titleOf = ({ counterparty, purpose, category }: EnrichedTxRow): string =>
    counterparty?.trim() || purpose?.trim() || (category === UNKLASSIFIZIERT ? _('(unclassified)') : category);

function subtitleOf(r: EnrichedTxRow, projekte: string[]): string {
    const parts = [deDate(r.bookingDate)];
    if (r.purpose && r.counterparty) parts.push(r.purpose.trim());
    if (r.category && r.category !== UNKLASSIFIZIERT) parts.push(r.category);
    if (projekte.length) parts.push(fmt(_('Project {names}'), { names: [...new Set(projekte)].join(', ') }));
    return parts.join('  ·  ');
}

export class BhBuchungRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBuchungRow',
                Template,
                InternalChildren: ['mark', 'no_receipt', 'amount', 'arrow'],
            },
            this,
        );
    }

    declare private _mark: Gtk.CheckButton;
    declare private _no_receipt: Gtk.Label;
    declare private _amount: Gtk.Label;
    declare private _arrow: Gtk.Image;
    private readonly actions: BuchungActions;

    constructor(r: EnrichedTxRow, projekte: string[], actions: BuchungActions) {
        super();
        const { mark } = actions;
        const title = titleOf(r);
        this.set_title(title);
        this.set_subtitle(subtitleOf(r, projekte));
        this._amount.set_label(eur(r.amount));
        this._amount.add_css_class(r.amount < 0 ? 'error' : 'success');
        this._no_receipt.set_visible(!mark && isOhneBeleg(r));
        this._arrow.set_visible(!mark);
        if (mark) {
            this._mark.set_active(mark.marked);
            this._mark.set_tooltip_text(fmt(_('Select: {title} · {date}'), { title, date: deDate(r.bookingDate) }));
            this.set_activatable_widget(this._mark);
        } else this.remove(this._mark); // hidden, it would still take room before the title
        // Last, so that filling the check box does not count as a click on it.
        this.actions = actions;
    }

    private _onOpen(): void {
        if (!this.actions.mark) this.actions.open();
    }

    private _onToggled(): void {
        this.actions?.mark?.toggle(this._mark.get_active());
    }
}

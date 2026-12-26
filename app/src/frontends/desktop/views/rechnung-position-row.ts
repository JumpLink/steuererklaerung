/** One line item of the invoice form: the fields, read and written as an {@link InvoiceItemDraft}. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { InvoiceItemDraft } from '../../../core/invoices/form.ts';
import { _ } from '../i18n.ts';
import Template from './rechnung-position-row.blp?template';

/** The VAT rates in the order of the template, in percent. */
export const VAT_OPTIONS = ['19', '7', '0'];

export class BhRechnungPositionRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungPositionRow',
                Template,
                InternalChildren: ['item_title', 'item_description', 'quantity', 'unit', 'unit_price', 'vat_rate'],
            },
            this,
        );
    }

    declare private _item_title: Adw.EntryRow;
    declare private _item_description: Adw.EntryRow;
    declare private _quantity: Adw.EntryRow;
    declare private _unit: Adw.EntryRow;
    declare private _unit_price: Adw.EntryRow;
    declare private _vat_rate: Adw.ComboRow;

    /** A field that counts for the total changed. */
    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    get item(): InvoiceItemDraft {
        return {
            title: this._item_title.get_text() ?? '',
            description: this._item_description.get_text() ?? '',
            quantity: this._quantity.get_text() ?? '',
            unit: this._unit.get_text() ?? '',
            unitPrice: this._unit_price.get_text() ?? '',
            vatRate: VAT_OPTIONS[this._vat_rate.get_selected()] ?? '19',
        };
    }

    set item(item: InvoiceItemDraft) {
        this._item_title.set_text(item.title);
        this._item_description.set_text(item.description ?? '');
        this._quantity.set_text(item.quantity);
        this._unit.set_text(item.unit ?? '');
        this._unit_price.set_text(item.unitPrice);
        this._vat_rate.set_selected(Math.max(0, VAT_OPTIONS.indexOf(item.vatRate)));
    }

    private _onTitle(): void {
        this.set_title(this._item_title.get_text()?.trim() || _('New line item'));
        this._onChanged();
    }

    private _onChanged(): void {
        this.onChanged?.();
    }

    private _onRemove(): void {
        this.onRemove?.();
    }
}

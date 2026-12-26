/** <BhVorsteuerOhneZahlungRow> — one incoming invoice settled by offset. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { round2 } from '../../../../core/lib/money.ts';
import type { ElsterVorsteuerOhneZahlung } from '../../data/settings.ts';
import { _ } from '../../i18n.ts';
import type { PostenRow } from './posten-liste.ts';
import Template from './vorsteuer-ohne-zahlung-row.blp?template';

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

export class BhVorsteuerOhneZahlungRow extends Adw.ExpanderRow implements PostenRow<ElsterVorsteuerOhneZahlung> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVorsteuerOhneZahlungRow',
                Template,
                InternalChildren: ['received', 'designation', 'net', 'input_vat', 'invoice_number', 'document'],
            },
            this,
        );
    }

    declare private _received: Adw.EntryRow;
    declare private _designation: Adw.EntryRow;
    declare private _net: Adw.SpinRow;
    declare private _input_vat: Adw.SpinRow;
    declare private _invoice_number: Adw.EntryRow;
    declare private _document: Adw.EntryRow;

    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    /** The entry as it is stored; what this form does not show is kept. */
    private stored!: ElsterVorsteuerOhneZahlung;

    get value(): ElsterVorsteuerOhneZahlung {
        return {
            ...this.stored,
            datum: text(this._received),
            bezeichnung: text(this._designation),
            netto: round2(this._net.get_value()),
            vorsteuer: round2(this._input_vat.get_value()),
            rechnungsnummer: text(this._invoice_number) || undefined,
            dokument_id: text(this._document) || undefined,
        };
    }

    set value(value: ElsterVorsteuerOhneZahlung) {
        this.stored = value;
        this._received.set_text(value.datum);
        this._designation.set_text(value.bezeichnung);
        this._net.set_value(value.netto);
        this._input_vat.set_value(value.vorsteuer);
        this._invoice_number.set_text(value.rechnungsnummer ?? '');
        this._document.set_text(value.dokument_id ?? '');
        this.showTitle();
    }

    private _onDesignation(): void {
        this.showTitle();
        this._onChanged();
    }

    private showTitle(): void {
        this.set_title(text(this._designation) || _('New invoice without payment'));
    }

    private _onRemove(): void {
        this.onRemove?.();
    }

    private _onChanged(): void {
        this.onChanged?.();
    }
}

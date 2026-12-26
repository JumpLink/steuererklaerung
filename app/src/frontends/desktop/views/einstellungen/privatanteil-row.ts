/** <BhPrivatanteilRow> — one Privatanteil: a gratuitous transfer that counts as business income. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { round2 } from '../../../../core/lib/money.ts';
import type { ElsterPrivatanteil } from '../../data/settings.ts';
import { _ } from '../../i18n.ts';
import type { PostenRow } from './posten-liste.ts';
import Template from './privatanteil-row.blp?template';

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

/** The VAT rates (fraction) in the order of the template. */
const UST_SATZ = [0, 0.07, 0.19];

export class BhPrivatanteilRow extends Adw.ExpanderRow implements PostenRow<ElsterPrivatanteil> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhPrivatanteilRow',
                Template,
                InternalChildren: ['designation', 'net', 'vat_rate'],
            },
            this,
        );
    }

    declare private _designation: Adw.EntryRow;
    declare private _net: Adw.SpinRow;
    declare private _vat_rate: Adw.ComboRow;

    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    /** The entry as it is stored; what this form does not show is kept. */
    private stored!: ElsterPrivatanteil;

    get value(): ElsterPrivatanteil {
        return {
            ...this.stored,
            bezeichnung: text(this._designation),
            netto: round2(this._net.get_value()),
            ust_satz: UST_SATZ[this._vat_rate.get_selected()] ?? 0.19,
        };
    }

    set value(value: ElsterPrivatanteil) {
        this.stored = value;
        this._designation.set_text(value.bezeichnung);
        this._net.set_value(value.netto);
        this._vat_rate.set_selected(
            Math.max(
                0,
                UST_SATZ.findIndex((rate) => Math.abs(rate - value.ust_satz) < 1e-6),
            ),
        );
        this.showTitle();
    }

    private _onDesignation(): void {
        this.showTitle();
        this._onChanged();
    }

    private showTitle(): void {
        this.set_title(text(this._designation) || _('New private share'));
    }

    private _onRemove(): void {
        this.onRemove?.();
    }

    private _onChanged(): void {
        this.onChanged?.();
    }
}

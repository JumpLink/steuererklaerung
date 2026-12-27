/** <BhGemeinerWertRow> — the gemeiner Wert of an asset, or of the part one partner took over. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { ElsterBetriebsaufgabe } from '../../../../core/config/index.ts';
import { _ } from '../../i18n.ts';
import type { PostenRow } from './posten-liste.ts';
import Template from './gemeiner-wert-row.blp?template';

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

export type GemeinerWert = ElsterBetriebsaufgabe['gemeine_werte'][number];

export class BhGemeinerWertRow extends Adw.ExpanderRow implements PostenRow<GemeinerWert> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhGemeinerWertRow',
                Template,
                InternalChildren: ['asset', 'fair_value', 'part', 'share', 'taken_by', 'own_business'],
            },
            this,
        );
    }

    declare private _asset: Adw.EntryRow;
    declare private _fair_value: Adw.SpinRow;
    declare private _part: Adw.EntryRow;
    declare private _share: Adw.SpinRow;
    declare private _taken_by: Adw.EntryRow;
    declare private _own_business: Adw.SwitchRow;

    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    /** The entry as it is stored; what this form does not show is kept. */
    private stored!: GemeinerWert;

    get value(): GemeinerWert {
        const anteil = this._share.get_value();
        return {
            ...this.stored,
            anlagegut_id: text(this._asset),
            gemeiner_wert: this._fair_value.get_value(),
            bezeichnung: text(this._part) || undefined,
            // 0 stands for the whole asset, which is stored as no share.
            anteil: anteil > 0 ? anteil : undefined,
            uebernehmer: text(this._taken_by) || undefined,
            realteilung: this._own_business.get_active() || undefined,
        };
    }

    set value(value: GemeinerWert) {
        this.stored = value;
        this._asset.set_text(value.anlagegut_id);
        this._fair_value.set_value(value.gemeiner_wert);
        this._part.set_text(value.bezeichnung ?? '');
        this._share.set_value(value.anteil ?? 0);
        this._taken_by.set_text(value.uebernehmer ?? '');
        this._own_business.set_active(value.realteilung ?? false);
        this.showTitle();
    }

    private _onAsset(): void {
        this.showTitle();
        this._onChanged();
    }

    private showTitle(): void {
        this.set_title(text(this._part) || text(this._asset) || _('New asset'));
    }

    private _onRemove(): void {
        this.onRemove?.();
    }

    private _onChanged(): void {
        this.onChanged?.();
    }
}

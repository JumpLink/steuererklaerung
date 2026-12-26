/** <BhAnlagegutRow> — one asset of the Anlageverzeichnis. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { round2 } from '../../../../core/lib/money.ts';
import type { ElsterAnlagegut } from '../../data/settings.ts';
import { _ } from '../../i18n.ts';
import type { PostenRow } from './posten-liste.ts';
import Template from './anlagegut-row.blp?template';

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

export class BhAnlagegutRow extends Adw.ExpanderRow implements PostenRow<ElsterAnlagegut> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAnlagegutRow',
                Template,
                InternalChildren: ['key', 'designation', 'acquired', 'cost', 'useful_life', 'book_value', 'kind'],
            },
            this,
        );
    }

    declare private _key: Adw.EntryRow;
    declare private _designation: Adw.EntryRow;
    declare private _acquired: Adw.EntryRow;
    declare private _cost: Adw.SpinRow;
    declare private _useful_life: Adw.SpinRow;
    declare private _book_value: Adw.SpinRow;
    declare private _kind: Adw.ComboRow;

    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    /** The entry as it is stored; what this form does not show is kept. */
    private stored!: ElsterAnlagegut;

    get value(): ElsterAnlagegut {
        return {
            ...this.stored,
            id: text(this._key),
            bezeichnung: text(this._designation),
            anschaffung: text(this._acquired),
            ahk: round2(this._cost.get_value()),
            nutzungsdauer_jahre: Math.round(this._useful_life.get_value()),
            restbuchwert_anfang: round2(this._book_value.get_value()),
            art: this._kind.get_selected() === 1 ? 'gebaeude' : 'beweglich',
        };
    }

    set value(value: ElsterAnlagegut) {
        this.stored = value;
        this._key.set_text(value.id);
        this._designation.set_text(value.bezeichnung);
        this._acquired.set_text(value.anschaffung);
        this._cost.set_value(value.ahk);
        this._useful_life.set_value(value.nutzungsdauer_jahre);
        this._book_value.set_value(value.restbuchwert_anfang);
        this._kind.set_selected(value.art === 'gebaeude' ? 1 : 0);
        this.showTitle();
    }

    private _onDesignation(): void {
        this.showTitle();
        this._onChanged();
    }

    private showTitle(): void {
        this.set_title(text(this._designation) || _('New asset'));
    }

    private _onRemove(): void {
        this.onRemove?.();
    }

    private _onChanged(): void {
        this.onChanged?.();
    }
}

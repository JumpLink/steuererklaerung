/**
 * <BhAufteilenTeilRow> — one part of a split transaction: category, VAT rate and amount. The part that
 * takes the remainder shows what the others leave instead of asking for an amount.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { TeilEingabe } from '../../../core/elster/splitbuchung.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { _, fmt } from '../i18n.ts';
import Template from './aufteilen-teil-row.blp?template';

/** What a part can be, the same for every part of the transaction. */
export interface TeilAuswahl {
    kategorien: readonly string[];
    steuersaetze: readonly number[];
}

/** „59,50" / „59.50" → 59.5; empty → null; anything else → NaN (the core then says what is wrong). */
function parseBetrag(text: string): number | null {
    const t = text.trim();
    if (!t) return null;
    return Number(t.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
}

export class BhAufteilenTeilRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAufteilenTeilRow',
                Template,
                InternalChildren: ['category', 'vat_rate', 'remainder', 'amount', 'remove'],
            },
            this,
        );
    }

    declare private _category: Gtk.DropDown;
    declare private _vat_rate: Gtk.DropDown;
    declare private _remainder: Gtk.Label;
    declare private _amount: Gtk.Entry;
    declare private _remove: Gtk.Button;

    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    constructor(private readonly auswahl: TeilAuswahl) {
        super();
        this._category.set_model(Gtk.StringList.new([...auswahl.kategorien]));
        this._vat_rate.set_model(Gtk.StringList.new(auswahl.steuersaetze.map((s) => `${Math.round(s * 100)} %`)));
    }

    /** Fill the row as part `n`; `rate` applies when the part names none. */
    fill(n: number, teil: TeilEingabe, rate: number, removable: boolean): void {
        const rest = Boolean(teil.rest);
        this.set_title(rest ? fmt(_('Part {n} · Remainder'), { n }) : fmt(_('Part {n}'), { n }));
        this._category.set_selected(Math.max(0, this.auswahl.kategorien.indexOf(teil.category)));
        const wanted = teil.vatRate ?? rate;
        this._vat_rate.set_selected(
            Math.max(
                0,
                this.auswahl.steuersaetze.findIndex((s) => Math.abs(s - wanted) < 1e-9),
            ),
        );
        this._remainder.set_visible(rest);
        this._amount.set_visible(!rest);
        this._amount.set_text(!rest && teil.betrag != null ? fmtDe(teil.betrag) : '');
        this._remove.set_visible(removable && !rest);
        this._remove.set_tooltip_text(fmt(_('Remove part {n}'), { n }));
    }

    /** What the row says, as the core takes it. */
    get teil(): TeilEingabe {
        return {
            category: this.auswahl.kategorien[this._category.get_selected()] ?? '',
            vatRate: this.auswahl.steuersaetze[this._vat_rate.get_selected()] ?? 0,
            ...(this._remainder.get_visible()
                ? { rest: true }
                : { betrag: parseBetrag(this._amount.get_text() ?? '') }),
        };
    }

    showRemainder(rest: number): void {
        this._remainder.set_label(`${fmtDe(rest)} €`);
        if (rest > 0) this._remainder.remove_css_class('error');
        else this._remainder.add_css_class('error');
    }

    private _onChanged(): void {
        this.onChanged?.();
    }

    private _onRemove(): void {
        this.onRemove?.();
    }
}

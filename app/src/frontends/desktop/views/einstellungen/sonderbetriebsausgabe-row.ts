/** <BhSonderbetriebsausgabeRow> — one expense of a partner. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { round2 } from '../../../../core/lib/money.ts';
import type { ElsterSonderbetriebsausgabe } from '../../data/settings.ts';
import { _ } from '../../i18n.ts';
import type { PostenRow } from './posten-liste.ts';
import Template from './sonderbetriebsausgabe-row.blp?template';

const text = (row: Adw.EntryRow): string => (row.get_text() ?? '').trim();

/** A GbR partner reduced to what the picker needs. */
export type Partner = { id: string; name: string };

export class BhSonderbetriebsausgabeRow extends Adw.ExpanderRow implements PostenRow<ElsterSonderbetriebsausgabe> {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSonderbetriebsausgabeRow',
                Template,
                InternalChildren: ['partner', 'partner_names', 'designation', 'amount'],
            },
            this,
        );
    }

    declare private _partner: Adw.ComboRow;
    declare private _partner_names: Gtk.StringList;
    declare private _designation: Adw.EntryRow;
    declare private _amount: Adw.SpinRow;

    private partners: readonly Partner[] = [];

    onChanged: (() => void) | null = null;
    onRemove: (() => void) | null = null;

    /** The entry as it is stored; what this form does not show is kept. */
    private stored!: ElsterSonderbetriebsausgabe;

    get value(): ElsterSonderbetriebsausgabe {
        return {
            ...this.stored,
            gesellschafter_id: this.partners[this._partner.get_selected()]?.id ?? '',
            bezeichnung: text(this._designation),
            betrag: round2(this._amount.get_value()),
        };
    }

    set value(value: ElsterSonderbetriebsausgabe) {
        this.stored = value;
        this._partner.set_selected(
            Math.max(
                0,
                this.partners.findIndex((p) => p.id === value.gesellschafter_id),
            ),
        );
        this._designation.set_text(value.bezeichnung);
        this._amount.set_value(value.betrag);
        this.showTitle();
    }

    /** The partners to choose from; set before the value. */
    offer(partners: readonly Partner[]): this {
        this.partners = partners;
        for (const { name } of partners) this._partner_names.append(name);
        return this;
    }

    private _onDesignation(): void {
        this.showTitle();
        this._onChanged();
    }

    private showTitle(): void {
        this.set_title(text(this._designation) || _('New special partner expense'));
    }

    private _onRemove(): void {
        this.onRemove?.();
    }

    private _onChanged(): void {
        this.onChanged?.();
    }
}

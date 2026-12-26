/** <BhHerleitungRow> — one line of a derivation; it opens when there is something behind it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './herleitung-row.blp?template';

/** A few words at the end of a line, in the colour that goes with them. */
export interface RowNote {
    label: string;
    css: 'success' | 'accent' | 'warning' | 'dim-label';
    tooltip?: string | null;
}

export interface HerleitungLine {
    title: string;
    subtitle?: string | null;
    /** Added or taken away. */
    sign?: '+' | '-';
    note?: RowNote;
    amount?: string;
    open?: () => void;
}

export function showNote(label: Gtk.Label, note: RowNote): void {
    label.set_label(note.label);
    label.set_tooltip_text(note.tooltip ?? null);
    label.add_css_class(note.css);
    label.set_visible(true);
}

export class BhHerleitungRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhHerleitungRow', Template, InternalChildren: ['sign', 'note', 'amount', 'arrow'] },
            this,
        );
    }

    declare private _sign: Gtk.Label;
    declare private _note: Gtk.Label;
    declare private _amount: Gtk.Label;
    declare private _arrow: Gtk.Image;

    private open: (() => void) | null = null;

    fill(line: HerleitungLine): this {
        this.set_title(line.title);
        this.set_subtitle(line.subtitle ?? '');
        if (line.sign) this._sign.set_label(line.sign === '-' ? '−' : '+');
        else this.remove(this._sign); // hidden, it would still take room before the title
        if (line.note) showNote(this._note, line.note);
        this._amount.set_label(line.amount ?? '');
        this._amount.set_visible(line.amount != null);
        this.open = line.open ?? null;
        this.set_activatable(this.open != null);
        this._arrow.set_visible(this.open != null);
        return this;
    }

    private _onOpen(): void {
        this.open?.();
    }
}

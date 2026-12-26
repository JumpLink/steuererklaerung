/** <BhAmountRow> — a line with an amount at its end, green or red where that says something, larger where it is the result. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './amount-row.blp';

export class BhAmountRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAmountRow', Template, InternalChildren: ['amount'] }, this);
    }

    declare private _amount: Gtk.Label;

    /** Fill the row; left out, a word keeps what the template says. */
    fill(words: { title?: string; subtitle?: string }, amount: string, accent?: 'success' | 'error' | 'heading'): this {
        if (words.title != null) this.set_title(words.title);
        if (words.subtitle != null) this.set_subtitle(words.subtitle);
        this._amount.set_label(amount);
        for (const name of ['success', 'error', 'heading']) this._amount.remove_css_class(name);
        if (accent) this._amount.add_css_class(accent);
        return this;
    }
}

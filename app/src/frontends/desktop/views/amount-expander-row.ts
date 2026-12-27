/** <BhAmountExpanderRow> — a sum that unfolds into the rows it is made of. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './amount-expander-row.blp?template';
import type { AmountAccent } from './amount-row.ts';

export class BhAmountExpanderRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass({ GTypeName: 'BhAmountExpanderRow', Template, InternalChildren: ['amount'] }, this);
    }

    declare private _amount: Gtk.Label;

    constructor(words: { title: string; subtitle: string }, amount: string, ...accents: AmountAccent[]) {
        super();
        this.set_title(words.title);
        this.set_subtitle(words.subtitle);
        this._amount.set_label(amount);
        this._amount.set_css_classes(['numeric', ...accents]);
    }
}

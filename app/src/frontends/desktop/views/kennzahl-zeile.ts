/** <BhKennzahlZeile> — one figure of the small table beside the result of a tax return. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './kennzahl-zeile.blp?template';

export class BhKennzahlZeile extends Gtk.Box {
    static {
        GObject.registerClass(
            { GTypeName: 'BhKennzahlZeile', Template, InternalChildren: ['caption', 'amount'] },
            this,
        );
    }

    declare private _caption: Gtk.Label;
    declare private _amount: Gtk.Label;

    constructor(caption: string, amount: string) {
        super();
        this._caption.set_label(caption);
        this._amount.set_label(amount);
    }
}

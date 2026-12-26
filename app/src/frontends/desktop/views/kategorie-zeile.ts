/** <BhKategorieZeile> — what went into one category, as an amount and as a bar beside the largest one. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { eur } from '../../../core/lib/format.ts';
import Template from './kategorie-zeile.blp?template';

export class BhKategorieZeile extends Gtk.Box {
    static {
        GObject.registerClass(
            { GTypeName: 'BhKategorieZeile', Template, InternalChildren: ['category', 'amount', 'share'] },
            this,
        );
    }

    declare private _category: Gtk.Label;
    declare private _amount: Gtk.Label;
    declare private _share: Gtk.LevelBar;

    constructor(category: string, amount: number, largest: number) {
        super();
        this._category.set_label(category);
        this._amount.set_label(eur(amount));
        this._share.set_value(amount / largest);
    }
}

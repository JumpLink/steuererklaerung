/** <BhArgumenteBox> — the arguments of a request, complete, in a box that scrolls. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './argumente-box.blp?template';

export class BhArgumenteBox extends Adw.Bin {
    static {
        GObject.registerClass({ GTypeName: 'BhArgumenteBox', Template, InternalChildren: ['words'] }, this);
    }

    declare private _words: Gtk.Label;

    constructor(text: string) {
        super();
        this._words.set_label(text);
    }
}

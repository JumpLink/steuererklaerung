/** <BhAbsendenNotice> — one doubt about the installed ERiC, shown above the fields of the send dialog. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './absenden-notice.blp?template';

export class BhAbsendenNotice extends Gtk.Box {
    static {
        GObject.registerClass({ GTypeName: 'BhAbsendenNotice', Template, InternalChildren: ['text'] }, this);
    }

    declare private _text: Gtk.Label;

    constructor(text: string) {
        super();
        this._text.set_label(text);
    }
}

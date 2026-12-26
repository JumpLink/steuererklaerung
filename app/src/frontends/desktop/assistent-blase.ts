/** <BhAssistentBlase> — one message of the conversation; the person's own stand at the end. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './assistent-blase.blp?template';

export class BhAssistentBlase extends Gtk.Box {
    static {
        GObject.registerClass({ GTypeName: 'BhAssistentBlase', Template, InternalChildren: ['words'] }, this);
    }

    declare private _words: Gtk.Label;

    constructor(text: string, mine: boolean) {
        super();
        this._words.set_label(text);
        if (mine) this.set_halign(Gtk.Align.END);
    }
}

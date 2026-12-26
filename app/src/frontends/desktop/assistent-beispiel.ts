/** <BhAssistentBeispiel> — an example question to send with one press. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './assistent-beispiel.blp?template';

export class BhAssistentBeispiel extends Gtk.Button {
    static {
        GObject.registerClass({ GTypeName: 'BhAssistentBeispiel', Template, InternalChildren: ['words'] }, this);
    }

    declare private _words: Gtk.Label;

    constructor(question: string) {
        super();
        this._words.set_label(question);
    }
}

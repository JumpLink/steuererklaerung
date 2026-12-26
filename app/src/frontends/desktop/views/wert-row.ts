/** <BhWertRow> — a fact with its name in the template and its value at the end of the line; without one it stays hidden. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './wert-row.blp?template';

export class BhWertRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhWertRow', Template, InternalChildren: ['words'] }, this);
    }

    declare private _words: Gtk.Label;

    set value(value: string | null | undefined) {
        this._words.set_label(value ?? '');
        this.set_visible(Boolean(value));
    }
}

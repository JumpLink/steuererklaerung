/** <BhWahlRow> — a line to choose by its check box, as plain text whatever characters it holds. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './wahl-row.blp?template';

export class BhWahlRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhWahlRow', Template, InternalChildren: ['check'] }, this);
    }

    declare private _check: Gtk.CheckButton;

    constructor(title: string, subtitle: string, chosen: boolean) {
        super();
        this.set_title(title);
        this.set_subtitle(subtitle);
        this.chosen = chosen;
    }

    set chosen(chosen: boolean) {
        this._check.set_active(chosen);
    }

    get chosen(): boolean {
        return this._check.get_active();
    }
}

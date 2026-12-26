/** <BhRueckzahlungExternDialog> — asks for the date of a refund that ran outside the accounts of the entity. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './rueckzahlung-extern-dialog.blp?template';

export class BhRueckzahlungExternDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhRueckzahlungExternDialog', Template, InternalChildren: ['date'] }, this);
    }

    declare private _date: Gtk.Entry;

    /** The date as it was typed, or null when the person cancelled. */
    ask(parent: Gtk.Widget): Promise<string | null> {
        this._date.set_text(new Date().toISOString().slice(0, 10));
        return new Promise((resolve) => {
            this.choose(parent, null, (_source, res) =>
                resolve(this.choose_finish(res) === 'confirm' ? this._date.get_text().trim() : null),
            );
        });
    }
}

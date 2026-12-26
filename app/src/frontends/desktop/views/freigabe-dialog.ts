/** <BhFreigabeDialog> — confirm the release of a form for transmission, with an optional note. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { _, fmt } from '../i18n.ts';
import Template from './freigabe-dialog.blp?template';

export class BhFreigabeDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhFreigabeDialog', Template, InternalChildren: ['note'] }, this);
    }

    declare private _note: Adw.EntryRow;

    /** Ask. Resolves with the note (possibly '') when the person releases the form, else with null. */
    ask(parent: Gtk.Widget, formTitle: string): Promise<string | null> {
        this.set_body(
            fmt(
                _(
                    'Release “{form}” for transmission. The release is bound to the current snapshot and lapses automatically as soon as the underlying data change.',
                ),
                { form: formTitle },
            ),
        );
        return new Promise((resolve) => {
            this.choose(parent, null, (_s, res) => {
                resolve(this.choose_finish(res) === 'confirm' ? (this._note.get_text() ?? '').trim() : null);
            });
        });
    }
}

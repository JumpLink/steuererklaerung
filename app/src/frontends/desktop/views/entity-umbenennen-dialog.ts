/** <BhEntityUmbenennenDialog> — ask for another display name of an entity. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { _, fmt } from '../i18n.ts';
import Template from './entity-umbenennen-dialog.blp?template';

export class BhEntityUmbenennenDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhEntityUmbenennenDialog', Template, InternalChildren: ['new_name'] },
            this,
        );
    }

    declare private _new_name: Adw.EntryRow;

    /** Resolves with the new name, or with null when there is none. */
    ask(parent: Gtk.Widget, name: string): Promise<string | null> {
        this.set_body(fmt(_('New display name for “{name}”.'), { name }));
        this._new_name.set_text(name);
        return new Promise((resolve) => {
            this.choose(parent, null, (_s, res) => {
                const wanted = (this._new_name.get_text() ?? '').trim();
                resolve(this.choose_finish(res) === 'save' && wanted && wanted !== name ? wanted : null);
            });
        });
    }
}

/** <BhAuswahlDialog> — pick one of a few things; the pick closes the dialog. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { phoneSizeDialog } from '../widgets/responsive.ts';
import Template from './auswahl-dialog.blp?template';
import { BhNextRow } from './next-row.ts';

export interface Auswahl<T> {
    title: string;
    /** What the dialog says when there is nothing to pick. */
    empty: string;
    items: readonly T[];
    words(item: T): { title: string; subtitle: string };
    pick(item: T): void;
}

export class BhAuswahlDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhAuswahlDialog', Template, InternalChildren: ['items'] }, this);
    }

    declare private _items: Adw.PreferencesGroup;

    /** `narrowSource` is a widget of the window, when `parent` is itself in a dialog. */
    openOver<T>(parent: Gtk.Widget, choice: Auswahl<T>, narrowSource: Gtk.Widget = parent): void {
        this.set_title(choice.title);
        if (!choice.items.length) this._items.set_description(choice.empty);
        for (const item of choice.items) {
            const { title, subtitle } = choice.words(item);
            const row = new BhNextRow().fill(title, subtitle);
            row.connect('activated', () => {
                this.close();
                choice.pick(item);
            });
            this._items.add(row);
        }
        phoneSizeDialog(this, 480, narrowSource);
        this.present(parent);
    }
}

/** <BhEintragRow> — one thing of a list that a person keeps, with a button to edit and one to remove it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './eintrag-row.blp?template';

/** What a button of the row does, and the words that say so. */
export interface EintragAktion {
    tooltip: string;
    run: () => void;
}

export class BhEintragRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhEintragRow', Template, InternalChildren: ['edit', 'remove'] }, this);
    }

    declare private _edit: Gtk.Button;
    declare private _remove: Gtk.Button;

    private onEdit: () => void = () => {};
    private onRemove: () => void = () => {};

    fill(words: { title: string; subtitle: string }, edit: EintragAktion, remove: EintragAktion): this {
        this.set_title(words.title);
        this.set_subtitle(words.subtitle);
        this._edit.set_tooltip_text(edit.tooltip);
        this._remove.set_tooltip_text(remove.tooltip);
        this.onEdit = edit.run;
        this.onRemove = remove.run;
        return this;
    }

    private _onEdit(): void {
        this.onEdit();
    }

    private _onRemove(): void {
        this.onRemove();
    }
}

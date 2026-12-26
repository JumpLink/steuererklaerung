/** <BhActionRow> — a line, maybe with a cost at its end, and one thing that can be done with it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './action-row.blp?template';

export interface RowAction {
    label: string;
    /** Says what the action is about; many rows carry the same label. */
    tooltip: string;
    run: () => void;
}

export class BhActionRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhActionRow', Template, InternalChildren: ['amount', 'button'] }, this);
    }

    declare private _amount: Gtk.Label;
    declare private _button: Gtk.Button;

    constructor(
        words: { title: string; subtitle: string },
        private readonly action: RowAction,
        cost?: string,
    ) {
        super();
        this.set_title(words.title);
        this.set_subtitle(words.subtitle);
        this._button.set_label(action.label);
        this._button.set_tooltip_text(action.tooltip);
        this._amount.set_visible(cost != null);
        this._amount.set_label(cost ?? '');
    }

    private _onClicked(): void {
        this.action.run();
    }
}

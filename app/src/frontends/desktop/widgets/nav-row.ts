/** <BhNavRow> — one row of the sidebar, with the open work of its view. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { markup } from '../views/markup.ts';
import Template from './nav-row.blp?template';

export class BhNavRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhNavRow', Template, InternalChildren: ['icon', 'badge'] }, this);
    }

    declare private _icon: Gtk.Image;
    declare private _badge: Gtk.Label;

    constructor(item: { icon: string; label: string; sub: string }) {
        super();
        this.set_title(markup(item.label));
        this.set_subtitle(markup(item.sub));
        this._icon.set_from_icon_name(item.icon);
    }

    /** The open work, or null for none. */
    set count(text: string | null) {
        this._badge.set_label(text ?? '');
        this._badge.set_visible(text !== null);
    }
}

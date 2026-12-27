/** <BhEntityRow> — one entity to switch to, ticked when it is the current one. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { markup } from '../views/markup.ts';
import type { EntitySwitcherItem } from './entity-liste.ts';
import Template from './entity-row.blp?template';

export class BhEntityRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhEntityRow', Template, InternalChildren: ['avatar', 'tick'] }, this);
    }

    declare private _avatar: Adw.Avatar;
    declare private _tick: Gtk.Image;

    constructor(item: EntitySwitcherItem, current: boolean) {
        super();
        this.set_title(markup(item.name));
        this.set_subtitle(markup(item.sub));
        this._avatar.set_text(item.name);
        this._tick.set_visible(current);
    }
}

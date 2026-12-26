/** <BhMenuPopover> — a menu of flat buttons whose entries come from what the view can do. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { BhMenuEintrag } from './menu-eintrag.ts';
import Template from './menu-popover.blp?template';

export interface MenuEntry {
    label: string;
    iconName?: string | null;
    run: () => void;
}

export class BhMenuPopover extends Gtk.Popover {
    static {
        GObject.registerClass({ GTypeName: 'BhMenuPopover', Template, InternalChildren: ['entries'] }, this);
    }

    declare private _entries: Gtk.Box;

    /** Append an entry; it closes the menu before it runs. */
    add({ label, iconName, run }: MenuEntry): BhMenuEintrag {
        const entry = new BhMenuEintrag();
        entry.text = label;
        entry.icon = iconName ?? '';
        entry.connect('clicked', run);
        this._entries.append(entry);
        return entry;
    }
}

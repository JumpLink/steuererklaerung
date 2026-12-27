/**
 * <BhEntitySwitcher> — the sidebar entity card (v3 design): colored-initials avatar (Adw.Avatar) +
 * name + role line, opening a popover with every workspace entity. Replaces the header-bar
 * DropDown; the design puts identity where the navigation lives.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { BhEntityListe, type EntityManageAction, type EntitySwitcherItem } from './entity-liste.ts';
import Template from './entity-switcher.blp?template';

export type { EntityManageAction, EntitySwitcherItem };

export class BhEntitySwitcher extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhEntitySwitcher',
                Template,
                InternalChildren: ['avatar', 'name_label', 'sub_label', 'chevron', 'button', 'popover'],
            },
            this,
        );
    }

    /** Fired after a USER choice. Programmatic setEntities() never fires it. */
    onChanged: ((id: string) => void) | null = null;

    /**
     * Fired for a registry action on the CURRENT entity (or, for `create`, on nothing in
     * particular). Left null by the storybook, where there is no manifest to manage.
     *
     * The switcher is where these belong: it is the only place in the app that already shows the
     * entity list, and before this the only way to add, rename or drop one was to hand-edit
     * steuererklaerung.json.
     */
    onManage: ((action: EntityManageAction, id: string) => void) | null = null;

    declare private _avatar: Adw.Avatar;
    declare private _name_label: Gtk.Label;
    declare private _sub_label: Gtk.Label;
    declare private _chevron: Gtk.Image;
    declare private _button: Gtk.MenuButton;
    declare private _popover: Gtk.Popover;

    /** Rebuild the card + popover list and show `selectedId` as the active identity. */
    setEntities(items: EntitySwitcherItem[], selectedId: string): void {
        const current = items.find((e) => e.id === selectedId) ?? items[0];
        if (!current) return;
        this._avatar.set_text(current.name);
        this._name_label.set_label(current.name);
        this._sub_label.set_label(current.sub);
        // The card stays clickable with a single entity as soon as management is wired up —
        // otherwise "add a second entity" would be unreachable precisely when you have one.
        const interactive = items.length > 1 || this.onManage !== null;
        this._button.set_sensitive(interactive);
        this._chevron.set_visible(interactive);
        const { onManage } = this;
        this._popover.set_child(
            new BhEntityListe(items, selectedId, {
                onChosen: (id) => {
                    this._popover.popdown();
                    if (id !== selectedId) this.onChanged?.(id);
                },
                onManage:
                    onManage &&
                    ((action) => {
                        this._popover.popdown();
                        onManage(action, selectedId);
                    }),
            }),
        );
    }
}

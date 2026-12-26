/**
 * <BhMenuEintrag> — one entry of a `.menu` popover: a flat, thumb-high button with an optional icon
 * and a left-aligned caption. Pressing it closes the popover it stands in.
 *
 * Shared by the overflow of a row, the menu of the content header and the scanner, which is the
 * point: the menus are the same surface at different sizes, and a user who learns one has learned
 * the others.
 */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './menu-eintrag.blp?template';

export class BhMenuEintrag extends Gtk.Button {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhMenuEintrag',
                Template,
                InternalChildren: ['image'],
                Properties: {
                    text: GObject.ParamSpec.string('text', 'text', 'The caption', GObject.ParamFlags.READWRITE, ''),
                    icon: GObject.ParamSpec.string('icon', 'icon', 'The icon', GObject.ParamFlags.READWRITE, ''),
                },
            },
            this,
        );
    }

    declare text: string;
    declare private _image: Gtk.Image;

    get icon(): string {
        return this._image.get_icon_name() ?? '';
    }

    set icon(name: string) {
        this._image.set_from_icon_name(name || null);
        this._image.set_visible(name !== '');
    }

    private _onClicked(): void {
        (this.get_ancestor(Gtk.Popover.$gtype) as Gtk.Popover | null)?.popdown();
    }
}

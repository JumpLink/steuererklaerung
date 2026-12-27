/** <BhInfoRow> — something to know: a line, and what it means. A warning has the warning icon. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './info-row.blp?template';
import { markup } from './util.ts';

export class BhInfoRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhInfoRow', Template, InternalChildren: ['icon'] }, this);
    }

    declare private _icon: Gtk.Image;

    constructor(line: string, subtitle = '', level: 'info' | 'warning' = 'info') {
        super();
        this.set_title(markup(line));
        this.set_subtitle(markup(subtitle));
        const warning = level === 'warning';
        this._icon.set_from_icon_name(warning ? 'dialog-warning-symbolic' : 'dialog-information-symbolic');
        this._icon.add_css_class(warning ? 'warning' : 'dim-label');
    }
}

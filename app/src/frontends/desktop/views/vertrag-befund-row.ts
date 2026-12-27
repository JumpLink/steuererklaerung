/** <BhVertragBefundRow> — one finding about the debits of a contract, and what it may mean. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { findingCss, findingHint, findingText } from './vertrag-labels.ts';
import Template from './vertrag-befund-row.blp?template';

export class BhVertragBefundRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhVertragBefundRow', Template, InternalChildren: ['icon'] }, this);
    }

    declare private _icon: Gtk.Image;

    constructor(finding: Parameters<typeof findingText>[0]) {
        super();
        this.set_title(findingText(finding));
        this.set_subtitle(findingHint(finding) ?? '');
        this._icon.add_css_class(findingCss(finding));
    }
}

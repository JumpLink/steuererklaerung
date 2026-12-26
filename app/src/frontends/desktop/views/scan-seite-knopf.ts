/** <BhScanSeiteKnopf> — one page of the scan, small, in the strip below the picture. */

import type Gdk from '@girs/gdk-4.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { _, fmt } from '../i18n.ts';
import Template from './scan-seite-knopf.blp?template';

export class BhScanSeiteKnopf extends Gtk.ToggleButton {
    static {
        GObject.registerClass({ GTypeName: 'BhScanSeiteKnopf', Template, InternalChildren: ['thumb'] }, this);
    }

    declare private _thumb: Gtk.Picture;

    constructor(number: number, photo: Gdk.Paintable, shown: boolean) {
        super();
        this._thumb.set_paintable(photo);
        this.set_active(shown);
        this.set_tooltip_text(fmt(_('Page {number}'), { number }));
    }
}

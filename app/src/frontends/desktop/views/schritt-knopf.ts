/** <BhSchrittKnopf> — leads to the view where an open point is settled. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { navigateTo, type NavViewId } from '../nav.ts';
import Template from './schritt-knopf.blp?template';

export class BhSchrittKnopf extends Gtk.Button {
    static {
        GObject.registerClass({ GTypeName: 'BhSchrittKnopf', Template }, this);
    }

    constructor(
        label: string,
        private readonly view: NavViewId,
    ) {
        super();
        this.set_label(label);
    }

    private _onClicked(): void {
        navigateTo(this, this.view);
    }
}

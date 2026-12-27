/** <BhKpiKarte> — a headline figure as a card. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import './kpi-inhalt.ts';
import type { BhKpiInhalt, Kpi } from './kpi-inhalt.ts';
import Template from './kpi-karte.blp?template';

export class BhKpiKarte extends Gtk.Box {
    static {
        GObject.registerClass({ GTypeName: 'BhKpiKarte', Template, InternalChildren: ['content'] }, this);
    }

    declare private _content: BhKpiInhalt;

    constructor(kpi: Kpi) {
        super();
        this._content.fill(kpi);
    }
}

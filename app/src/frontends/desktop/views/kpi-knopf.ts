/** <BhKpiKnopf> — a headline figure as a card one can press: it leads to where the figure comes from. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import './kpi-inhalt.ts';
import type { BhKpiInhalt, Kpi } from './kpi-inhalt.ts';
import Template from './kpi-knopf.blp?template';

export class BhKpiKnopf extends Gtk.Button {
    static {
        GObject.registerClass({ GTypeName: 'BhKpiKnopf', Template, InternalChildren: ['figures'] }, this);
    }

    declare private _figures: BhKpiInhalt;

    /** `leadsTo` names the way for the pointer, and for the tests that look for the card. */
    constructor(kpi: Kpi, leadsTo: string, open: () => void) {
        super();
        this._figures.fill(kpi);
        this.set_tooltip_text(leadsTo);
        this.connect('clicked', open);
    }
}

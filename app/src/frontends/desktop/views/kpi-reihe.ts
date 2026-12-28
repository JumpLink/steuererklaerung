/**
 * <BhKpiReihe> — a row of headline figures: up to `max` side by side, on a phone two, or one when a
 * number needs more than half of it.
 *
 * The phone rule is a floor AND a ceiling, see `kpiColumns`: at 360 px one card per line spends the
 * whole first screen on numbers before any list starts, and a flow box left to itself fits three of
 * them and makes none readable.
 *
 * Only for rows of NUMBERS. Charts stay one below the other on a phone: half its screen is not a chart.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { onNarrow } from '../widgets/narrow.ts';
import { kpiColumns } from '../widgets/phone-rules.ts';
import type { Kpi } from './kpi-inhalt.ts';
import { BhKpiKarte } from './kpi-karte.ts';
import Template from './kpi-reihe.blp?template';

export class BhKpiReihe extends Adw.Bin {
    static {
        GObject.registerClass({ GTypeName: 'BhKpiReihe', Template, InternalChildren: ['flow'] }, this);
    }

    declare private _flow: Gtk.FlowBox;
    private cards: Gtk.Widget[];
    private max: number;
    private narrow: boolean;

    constructor() {
        super();
        this.cards = [];
        this.max = 4;
        this.narrow = false;
        onNarrow(this, (narrow) => {
            this.narrow = narrow;
            // After the cards were told too: on a phone they drop their trend line, which counts here.
            queueMicrotask(() => this.arrange());
        });
    }

    fill(kpis: Kpi[], max = 4): this {
        return this.setCards(
            kpis.map((kpi) => new BhKpiKarte(kpi)),
            max,
        );
    }

    /** The same row with cards made elsewhere, for example such as one can press. */
    setCards(cards: Gtk.Widget[], max = 4): this {
        this._flow.remove_all();
        for (const card of cards) this._flow.append(card);
        this.cards = cards;
        this.max = max;
        this.arrange();
        return this;
    }

    private arrange(): void {
        const widest = Math.max(0, ...this.cards.map((card) => card.measure(Gtk.Orientation.HORIZONTAL, -1)[0]));
        const { min, max } = kpiColumns(this.cards.length, this.narrow, this.max, widest);
        this._flow.set_min_children_per_line(min);
        this._flow.set_max_children_per_line(max);
    }
}

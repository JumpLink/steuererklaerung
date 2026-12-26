/** <BhKpiInhalt> — what a headline figure's card holds: its name, the figure, a line below and, where it has one, its trend. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import '../widgets/chart.ts';
import type { BhChart } from '../widgets/chart.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { onNarrow } from '../widgets/narrow.ts';
import Template from './kpi-inhalt.blp?template';

/** One headline figure, which the design shows as a card and not as a row of a list. */
export interface Kpi {
    label: string;
    value: string;
    accent?: 'success' | 'error';
    sub?: string;
    /**
     * Glossary term explained by a "?" beside the label, when Lernmodus is on.
     *
     * A KPI label IS the technical term — "Rohertrag", "Betriebsergebnis" — so this is where a
     * stranger needs the explanation, not in a manual they would have to know to look for.
     */
    help?: string;
    /** The trend beside the figure. */
    spark?: { values: number[]; color: string };
}

export class BhKpiInhalt extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKpiInhalt',
                Template,
                InternalChildren: ['caption', 'help', 'value', 'spark', 'sub'],
            },
            this,
        );
    }

    declare private _caption: Gtk.Label;
    declare private _help: BhGlossaryHelp;
    declare private _value: Gtk.Label;
    declare private _spark: BhChart;
    declare private _sub: Gtk.Label;

    fill({ label, value, accent, sub, help, spark }: Kpi): void {
        this._caption.set_label(label);
        if (help) this._help.explain(help);
        this._value.set_label(value);
        this._value.set_css_classes(['title-2', 'numeric', ...(accent ? [accent] : [])]);
        this._sub.set_label(sub ?? '');
        this._sub.set_visible(Boolean(sub));
        if (!spark) return;
        this._spark.setData({ type: 'sparkline', ...spark });
        // 90 px of trend is more than half a card on a phone and was the floor that kept the whole
        // window at 486 px; the number beside it is worth more, so a phone keeps the number.
        onNarrow(this, (narrow) => this._spark.set_visible(!narrow));
    }
}

/**
 * Native chart widget (grouped bars · area+line · sparkline), the GTK counterpart of the web `bh-chart`.
 * `@steuererklaerung/charts` decides what a chart looks like; {@link BhDrawing} is what it is painted on.
 *
 * Gridlines and axis labels use the foreground colour. The colours of the series come from the caller.
 */

import GObject from '@girs/gobject-2.0';
import { CHART_HEIGHTS, paintChart, type ChartSpec } from '@steuererklaerung/charts';

import { BhDrawing } from './drawing.ts';

export class BhChart extends BhDrawing {
    static {
        GObject.registerClass({ GTypeName: 'BhChart' }, this);
    }

    constructor() {
        super();
        this.hexpand = true;
        this.content_height = CHART_HEIGHTS.bars;
    }

    /** Replace the data + redraw. Also sizes the widget height to suit the chart type. */
    setData(spec: ChartSpec): void {
        this.painter = (surface, size, foreground) => paintChart(surface, spec, size, foreground);
        this.content_height = CHART_HEIGHTS[spec.type];
        this.queue_draw();
    }
}

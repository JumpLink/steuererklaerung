/** The desktop's `widgets/chart.ts` on a phone: the same chart, painted on a canvas instead of with Cairo. */
import Adw from "@girs/adw-1";
import GObject from "@girs/gobject-2.0";
import { Canvas2DBridge, type NsCanvasRenderingContext2D } from "@gjsify/adwaita-nativescript/canvas2d";
import {
  CHART_HEIGHTS,
  paintChart,
  type ChartSpec,
  type ChartSurface,
  type Point,
  type Rgba,
} from "../../../packages/charts/src/index.ts";

const css = ({ r, g, b, a }: Rgba): string => `rgba(${[r, g, b].map((part) => Math.round(part * 255)).join(", ")}, ${a})`;

function canvasSurface(ctx: NsCanvasRenderingContext2D): ChartSurface {
  const trace = (points: Point[]): void => {
    ctx.beginPath();
    points.forEach(({ x, y }, i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  };
  return {
    strokeLine(points, width, color) {
      ctx.strokeStyle = css(color);
      ctx.lineWidth = width;
      trace(points);
      ctx.stroke();
    },
    fillPolygon(points, color) {
      ctx.fillStyle = css(color);
      trace(points);
      ctx.closePath();
      ctx.fill();
    },
    fillRect(x, y, width, height, color) {
      ctx.fillStyle = css(color);
      ctx.fillRect(x, y, width, height);
    },
    fillText(text, centerX, y, size, color) {
      ctx.fillStyle = css(color);
      ctx.font = `${size}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(text, centerX, y);
    },
  };
}

/** The text colour of the theme: libadwaita's `--view-fg-color`. */
const foreground = (): Rgba =>
  Adw.StyleManager.get_default().get_dark() ? { r: 1, g: 1, b: 1, a: 1 } : { r: 0, g: 0, b: 0.024, a: 0.8 };

export class BhChart extends Canvas2DBridge {
  private spec?: ChartSpec;

  static {
    GObject.registerClass({ GTypeName: "BhChart" }, this);
  }

  constructor() {
    super();
    this.hexpand = true;
    this.contentHeight = CHART_HEIGHTS.bars;
    this.onReady(() => this.paint());
    this.onResize(() => this.paint());
  }

  setData(spec: ChartSpec): void {
    this.spec = spec;
    this.contentHeight = CHART_HEIGHTS[spec.type];
    this.paint();
  }

  private paint(): void {
    const { canvas, spec } = this;
    const ctx = this.getContext("2d");
    if (!canvas || !ctx || !spec) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    paintChart(canvasSurface(ctx), spec, canvas, foreground());
    this.queue_draw();
  }
}

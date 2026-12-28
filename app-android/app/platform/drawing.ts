/** The desktop's `widgets/drawing.ts` on a phone: a canvas of Android instead of a context of Cairo. */
import Adw from "@girs/adw-1";
import GObject from "@girs/gobject-2.0";
import { Canvas2DBridge } from "@gjsify/adwaita-nativescript/canvas2d";
import type { Rgba } from "../../../packages/charts/src/index.ts";
import { canvasSurface } from "../../../app/src/frontends/desktop/widgets/chart-canvas.ts";
import type { Painter } from "../../../app/src/frontends/desktop/widgets/drawing.ts";

/** The text colour of the theme: libadwaita's `--view-fg-color`. */
const foreground = (): Rgba =>
  Adw.StyleManager.get_default().get_dark() ? { r: 1, g: 1, b: 1, a: 1 } : { r: 0, g: 0, b: 0.024, a: 0.8 };

export class BhDrawing extends Canvas2DBridge {
  static {
    GObject.registerClass({ GTypeName: "BhDrawing" }, this);
  }

  painter: Painter | null = null;

  constructor() {
    super();
    // The size is told in the middle of a layout, in which Android does not show what is drawn.
    const later = (): void => void this.requestAnimationFrame(() => this.queue_draw());
    this.onResize(later);
    // Android makes the view anew whenever its page comes back, and with it an empty canvas.
    this.on("loaded", () => this.onReady(later));
  }

  override queue_draw(): void {
    const { canvas } = this;
    const ctx = this.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.painter?.(canvasSurface(ctx), { width: canvas.width, height: canvas.height }, foreground());
    super.queue_draw();
  }
}

import { Canvas2DBridge } from "@gjsify/adwaita-nativescript/canvas2d";
import { GridLayout, Image, type TouchGestureEventData } from "@nativescript/core";
import { moveCorner, WHOLE, type Corners, type Point } from "../../../packages/scan/src/corners.ts";
import type { Picture } from "../scan/protocol.ts";

/** Room around the photo, so that a corner at its edge can still be taken. */
const EDGE = 20;
const HANDLE = 11;
const ACCENT = "#3584e4";

/**
 * A photo with the four corners of the paper on it. A drag may start anywhere and moves the nearest
 * corner by the same distance, so the finger never covers the corner it moves.
 */
export class CornerEditor extends GridLayout {
  private readonly image = new Image();
  private readonly area = new Canvas2DBridge();
  private photo: Picture | null = null;
  private corners: Corners = WHOLE;
  private drag: { corner: number; from: Point; start: Point } | null = null;

  /** Told after every move by the person. */
  onChanged: ((corners: Corners) => void) | null = null;

  constructor() {
    super();
    this.image.stretch = "aspectFit";
    this.image.margin = EDGE;
    this.addChild(this.image);
    this.addChild(this.area);
    // Told in the middle of a layout, in which Android does not show what is drawn.
    const redraw = (): void => void this.area.requestAnimationFrame(() => this.draw());
    this.area.onResize(redraw);
    // Android makes the view anew whenever the page comes back, and with it an empty canvas.
    this.area.on("loaded", () => this.area.onReady(redraw));
    this.area.on("touch", (event) => this.touched(event as TouchGestureEventData));
  }

  show(photo: Picture, corners: Corners): void {
    this.photo = photo;
    this.image.src = photo.path;
    this.setCorners(corners);
  }

  setCorners(corners: Corners): void {
    this.corners = corners;
    this.draw();
  }

  /** Where the photo lies in the drawing area. */
  private frame(): { x: number; y: number; width: number; height: number } {
    const canvas = this.area.canvas;
    if (!canvas || !this.photo) return { x: EDGE, y: EDGE, width: 1, height: 1 };
    const [width, height] = [canvas.width - 2 * EDGE, canvas.height - 2 * EDGE];
    const scale = Math.min(width / this.photo.width, height / this.photo.height);
    const [w, h] = [this.photo.width * scale, this.photo.height * scale];
    return { x: EDGE + (width - w) / 2, y: EDGE + (height - h) / 2, width: w, height: h };
  }

  private placed(): Point[] {
    const frame = this.frame();
    return this.corners.map(({ x, y }) => ({ x: frame.x + x * frame.width, y: frame.y + y * frame.height }));
  }

  private touched(event: TouchGestureEventData): void {
    const at = { x: event.getX(), y: event.getY() };
    if (event.action === "down") {
      const distances = this.placed().map(({ x, y }) => Math.hypot(x - at.x, y - at.y));
      const corner = distances.indexOf(Math.min(...distances));
      this.drag = { corner, from: at, start: this.corners[corner] };
    } else if (event.action === "move" && this.drag) {
      const { corner, from, start } = this.drag;
      const { width, height } = this.frame();
      const to = { x: start.x + (at.x - from.x) / width, y: start.y + (at.y - from.y) / height };
      this.setCorners(moveCorner(this.corners, corner, to));
      this.onChanged?.(this.corners);
    } else {
      this.drag = null;
    }
  }

  private draw(): void {
    const context = this.area.getContext("2d");
    if (!context || !this.photo) return;
    const placed = this.placed();
    const trace = (points: readonly Point[]): void => {
      context.beginPath();
      points.forEach(({ x, y }, i) => (i === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
      context.closePath();
    };
    context.clearRect(0, 0, context.canvas.width, context.canvas.height);
    context.strokeStyle = ACCENT;
    context.lineWidth = 2;
    trace(placed);
    context.stroke();
    context.fillStyle = "#ffffff";
    context.lineWidth = 3;
    for (const { x, y } of placed) {
      // The canvas has no arcs.
      trace(
        Array.from({ length: 24 }, (_point, i) => {
          const angle = (i / 12) * Math.PI;
          return { x: x + HANDLE * Math.cos(angle), y: y + HANDLE * Math.sin(angle) };
        }),
      );
      context.fill();
      context.stroke();
    }
    this.area.queue_draw();
  }
}

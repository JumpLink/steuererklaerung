/**
 * A {@link Sheet} drawn with cairo and Pango, which only GJS has.
 *
 * They are reached through a cast like in `packages/dms/src/pdf-thumb.ts`, not through a static `gi://`
 * import, so that the module also loads on Node. Under GJS cairo's PDFSurface has no target in memory:
 * the file is written to the temp folder and read back.
 */

import { fitted, INK, type Box, type Ink, type Sheet, type TextStyle } from './sheet.ts';

interface CairoContext {
    setSourceRGB(r: number, g: number, b: number): void;
    setLineWidth(w: number): void;
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    rectangle(x: number, y: number, w: number, h: number): void;
    stroke(): void;
    fill(): void;
    save(): void;
    restore(): void;
    translate(x: number, y: number): void;
    scale(x: number, y: number): void;
    setSourceSurface(surface: CairoSurface, x: number, y: number): void;
    paint(): void;
    showPage(): void;
}
interface CairoSurface {
    flush(): void;
    finish(): void;
}
interface CairoPicture extends CairoSurface {
    getWidth(): number;
    getHeight(): number;
}
interface PangoLayout {
    set_text(text: string, len: number): void;
    set_width(w: number): void;
    set_alignment(a: number): void;
    set_font_description(desc: unknown): void;
    get_pixel_size(): [number, number];
}
interface GjsRuntime {
    imports?: {
        cairo: {
            PDFSurface: new (filename: string, width: number, height: number) => CairoSurface;
            Context: new (surface: CairoSurface) => CairoContext;
            ImageSurface: { createFromPNG(path: string): CairoPicture };
        };
        gi: {
            GLib: {
                build_filenamev(parts: string[]): string;
                get_tmp_dir(): string;
                file_get_contents(path: string): [boolean, Uint8Array];
                unlink(path: string): number;
            };
            Pango: {
                SCALE: number;
                Alignment: { LEFT: number; RIGHT: number };
                FontDescription: { from_string(s: string): unknown };
            };
            PangoCairo: {
                create_layout(ctx: CairoContext): PangoLayout;
                show_layout(ctx: CairoContext, layout: PangoLayout): void;
            };
        };
    };
}

const runtime = (): GjsRuntime['imports'] => (globalThis as unknown as GjsRuntime).imports;

/** Whether PDF files can be drawn here. */
export function pdfRenderingAvailable(): boolean {
    const imports = runtime();
    return !!imports?.cairo && !!imports.gi?.PangoCairo;
}

let counter = 0;
// Two processes (the app and `steuer web`) may draw at the same time, and both count from 0.
const PROCESS = Math.floor(Math.random() * 1e12).toString(36);

export function newSheet(width: number, height: number): Sheet {
    const imports = runtime();
    if (!imports || !pdfRenderingAvailable()) {
        throw new Error('PDF-Rendering benötigt die GJS-Laufzeit (Cairo/Pango). Nutze den GJS-Build (steuer web / app).');
    }
    const { cairo } = imports;
    const { GLib, Pango, PangoCairo } = imports.gi;
    const file = GLib.build_filenamev([GLib.get_tmp_dir(), `bh-sheet-${PROCESS}-${counter++}.pdf`]);
    const surface = new cairo.PDFSurface(file, width, height);
    const ctx = new cairo.Context(surface);

    const setInk = ([red, green, blue]: Ink): void => ctx.setSourceRGB(red, green, blue);
    const layoutOf = (text: string, style: TextStyle): PangoLayout => {
        const layout = PangoCairo.create_layout(ctx);
        const font = `Sans ${style.bold ? 'Bold ' : ''}${style.size ?? 9}`;
        layout.set_font_description(Pango.FontDescription.from_string(font));
        if (style.width != null) layout.set_width(style.width * Pango.SCALE);
        layout.set_alignment(style.align === 'right' ? Pango.Alignment.RIGHT : Pango.Alignment.LEFT);
        layout.set_text(text, -1);
        return layout;
    };

    return {
        text(x, y, text, style = {}) {
            const layout = layoutOf(text, style);
            setInk(style.color ?? INK.black);
            ctx.moveTo(x, y);
            PangoCairo.show_layout(ctx, layout);
            return layout.get_pixel_size()[1];
        },
        measure(text, style = {}) {
            const [w, h] = layoutOf(text, style).get_pixel_size();
            return { width: w, height: h };
        },
        line(fromX, toX, y) {
            setInk(INK.line);
            ctx.setLineWidth(0.5);
            ctx.moveTo(fromX, y);
            ctx.lineTo(toX, y);
            ctx.stroke();
        },
        boxes(boxes: readonly Box[]) {
            setInk(INK.black);
            for (const box of boxes) ctx.rectangle(box.x, box.y, box.width, box.height);
            ctx.fill();
        },
        picture(path, room) {
            const picture = cairo.ImageSurface.createFromPNG(path);
            const place = fitted(picture.getWidth(), picture.getHeight(), room);
            ctx.save();
            ctx.translate(place.x, place.y);
            ctx.scale(place.width / picture.getWidth(), place.height / picture.getHeight());
            ctx.setSourceSurface(picture, 0, 0);
            ctx.paint();
            ctx.restore();
        },
        endPage: () => ctx.showPage(),
        finish() {
            surface.flush();
            surface.finish();
            const [ok, data] = GLib.file_get_contents(file);
            GLib.unlink(file);
            if (!ok) throw new Error('PDF konnte nicht gelesen werden.');
            return new Uint8Array(data);
        },
    };
}

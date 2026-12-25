/** Picture files to pixels and back, with GdkPixbuf. */

/// <reference types="@girs/gdkpixbuf-2.0/ambient" />
// `gi://` and not `@girs/…`: a worker without GTK is otherwise bundled for Node with an empty module.
import GdkPixbuf from 'gi://GdkPixbuf?version=2.0';
import Gio from 'gi://Gio?version=2.0';
import GLib from 'gi://GLib?version=2.0';
import { blank, type Pixels } from '@steuererklaerung/scan';

import { _ } from '../../../core/lib/i18n.ts';
import type { Picture } from './protocol.ts';

const QUALITY = '82';

/** Upright, whatever way the camera was held, and with no side longer than `longest`. */
export function decode(file: Uint8Array, longest: number): Pixels {
    let picture: GdkPixbuf.Pixbuf | null;
    try {
        const stream = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(file));
        picture = GdkPixbuf.Pixbuf.new_from_stream(stream, null);
    } catch {
        picture = null;
    }
    if (!picture) throw new Error(_('This picture cannot be read.'));
    picture = picture.apply_embedded_orientation() ?? picture;
    const factor = longest / Math.max(picture.get_width(), picture.get_height());
    if (factor < 1) {
        const [width, height] = [picture.get_width(), picture.get_height()].map((side) => Math.round(side * factor));
        picture = picture.scale_simple(width, height, GdkPixbuf.InterpType.BILINEAR) ?? picture;
    }
    return pixelsOf(picture);
}

function pixelsOf(picture: GdkPixbuf.Pixbuf): Pixels {
    const out = blank(picture.get_width(), picture.get_height());
    const from = picture.get_pixels();
    const [channels, row] = [picture.get_n_channels(), picture.get_rowstride()];
    for (let y = 0, to = 0; y < out.height; y++) {
        for (let x = 0, at = y * row; x < out.width; x++, at += channels, to += 4) {
            // A transparent part counts as white paper.
            const alpha = channels === 4 ? from[at + 3] / 255 : 1;
            for (let i = 0; i < 3; i++) out.data[to + i] = from[at + i] * alpha + 255 * (1 - alpha);
            out.data[to + 3] = 255;
        }
    }
    return out;
}

export function encode({ width, height, data }: Pixels): Picture {
    const rgb = new Uint8Array(width * height * 3);
    for (let from = 0, to = 0; from < data.length; from += 4) {
        rgb[to++] = data[from];
        rgb[to++] = data[from + 1];
        rgb[to++] = data[from + 2];
    }
    const { Pixbuf, Colorspace } = GdkPixbuf;
    const picture = Pixbuf.new_from_bytes(new GLib.Bytes(rgb), Colorspace.RGB, false, 8, width, height, width * 3);
    const [ok, jpeg] = picture.save_to_bufferv('jpeg', ['quality'], [QUALITY]);
    if (!ok) throw new Error(_('The page could not be saved as a picture.'));
    return { jpeg: Uint8Array.from(jpeg), width, height };
}

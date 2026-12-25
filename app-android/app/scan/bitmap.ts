/** Picture files to pixels and back, with Android's own decoders. */
import { _ } from '../../../app/src/core/lib/i18n.ts';
import type { Pixels } from '../../../packages/scan/src/pixels.ts';
import { newFile, sharedBuffer } from './files.ts';
import type { Picture } from './protocol.ts';

declare const android: any;
declare const java: any;

const QUALITY = 82;

/** How far the camera was turned. A HEIF decoder has already turned the picture itself. */
function degreesOf(path: string, type: string | null): number {
    if (type?.includes('hei')) return 0;
    const { ExifInterface } = android.media;
    const orientation = new ExifInterface(path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
    return { 3: 180, 6: 90, 8: 270 }[orientation as 3 | 6 | 8] ?? 0;
}

/** Upright and with no side longer than `longest`. */
export function decode(path: string, longest: number): Pixels {
    const { BitmapFactory, Bitmap, Canvas, Color, Matrix } = android.graphics;
    const options = new BitmapFactory.Options();
    options.inJustDecodeBounds = true;
    BitmapFactory.decodeFile(path, options);
    const size = Math.max(options.outWidth, options.outHeight);
    if (size <= 0) throw new Error(_('This picture cannot be read.'));
    options.inJustDecodeBounds = false;
    // Whole steps while loading keep a large photo out of memory; the rest is scaled below.
    options.inSampleSize = Math.max(1, 2 ** Math.floor(Math.log2(size / longest)));
    const photo = BitmapFactory.decodeFile(path, options);
    if (!photo) throw new Error(_('This picture cannot be read.'));

    const matrix = new Matrix();
    const factor = Math.min(1, longest / Math.max(photo.getWidth(), photo.getHeight()));
    matrix.postScale(factor, factor);
    matrix.postRotate(degreesOf(path, options.outMimeType));
    const turned = Bitmap.createBitmap(photo, 0, 0, photo.getWidth(), photo.getHeight(), matrix, true);
    const [width, height] = [turned.getWidth(), turned.getHeight()];
    // A transparent part counts as white paper.
    const page = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
    const canvas = new Canvas(page);
    canvas.drawColor(Color.WHITE);
    canvas.drawBitmap(turned, 0, 0, null);
    const { buffer, bytes } = sharedBuffer(width * height * 4);
    page.copyPixelsToBuffer(buffer);
    for (const bitmap of [photo, turned, page]) bitmap.recycle();
    return { width, height, data: new Uint8ClampedArray(bytes.buffer) };
}

export function encode({ width, height, data }: Pixels, kind: string): Picture {
    const { Bitmap } = android.graphics;
    const { buffer, bytes } = sharedBuffer(data.length);
    bytes.set(data);
    const bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
    bitmap.copyPixelsFromBuffer(buffer);
    const file = newFile(kind, 'jpg');
    const out = new java.io.FileOutputStream(file);
    try {
        if (!bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)) {
            throw new Error(_('The page could not be saved as a picture.'));
        }
    } finally {
        out.close();
        bitmap.recycle();
    }
    return { path: file.getAbsolutePath(), width, height };
}

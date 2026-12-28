/** The desktop's `scan/pictures.ts` on a phone: picture files to pixels and back, with Android's decoders. */
import { _ } from "../../../app/src/core/lib/i18n.ts";
import type { Picture } from "../../../app/src/frontends/desktop/scan/protocol.ts";
import type { Pixels } from "../../../packages/scan/src/pixels.ts";
import { fromJava, sharedBuffer, toJava } from "./bytes";

declare const android: any;
declare const java: any;

const QUALITY = 82;

/** How far the camera was turned. A HEIF decoder has already turned the picture itself. */
function degreesOf(file: any, type: string | null): number {
  if (type?.includes("hei")) return 0;
  const { ExifInterface } = android.media;
  const exif = new ExifInterface(new java.io.ByteArrayInputStream(file));
  const orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
  return { 3: 180, 6: 90, 8: 270 }[orientation as 3 | 6 | 8] ?? 0;
}

/** Upright and with no side longer than `longest`. */
export function decode(content: Uint8Array, longest: number): Pixels {
  const { BitmapFactory, Bitmap, Canvas, Color, Matrix } = android.graphics;
  const file = toJava(content);
  const options = new BitmapFactory.Options();
  options.inJustDecodeBounds = true;
  BitmapFactory.decodeByteArray(file, 0, file.length, options);
  const size = Math.max(options.outWidth, options.outHeight);
  if (size <= 0) throw new Error(_("This picture cannot be read."));
  options.inJustDecodeBounds = false;
  // Whole steps while loading keep a large photo out of memory; the rest is scaled below.
  options.inSampleSize = Math.max(1, 2 ** Math.floor(Math.log2(size / longest)));
  const photo = BitmapFactory.decodeByteArray(file, 0, file.length, options);
  if (!photo) throw new Error(_("This picture cannot be read."));

  const matrix = new Matrix();
  const factor = Math.min(1, longest / Math.max(photo.getWidth(), photo.getHeight()));
  matrix.postScale(factor, factor);
  matrix.postRotate(degreesOf(file, options.outMimeType));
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

export function encode({ width, height, data }: Pixels): Picture {
  const { Bitmap } = android.graphics;
  const { buffer, bytes } = sharedBuffer(data.length);
  bytes.set(data);
  const bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
  bitmap.copyPixelsFromBuffer(buffer);
  const out = new java.io.ByteArrayOutputStream();
  const done = bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, out);
  bitmap.recycle();
  if (!done) throw new Error(_("The page could not be saved as a picture."));
  return { jpeg: fromJava(out), width, height };
}

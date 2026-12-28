/** The first page of a PDF as a PNG, drawn by Android, to look at what the app has written. */
import { fromJava, toJava } from "../app/scan/bytes";

declare const android: any;
declare const java: any;

/** Null for a file Android cannot open. */
export function firstPage(pdf: Uint8Array, wide: number): Uint8Array | null {
  const { Bitmap, Color } = android.graphics;
  const { PdfRenderer } = android.graphics.pdf;
  const { ParcelFileDescriptor } = android.os;
  // The renderer reads from a file only.
  const copy = java.io.File.createTempFile("page", ".pdf");
  let opened: any = null;
  try {
    const out = new java.io.FileOutputStream(copy);
    out.write(toJava(pdf));
    out.close();
    opened = ParcelFileDescriptor.open(copy, ParcelFileDescriptor.MODE_READ_ONLY);
    const renderer = new PdfRenderer(opened);
    const page = renderer.openPage(0);
    const scale = wide / page.getWidth();
    const [width, height] = [page.getWidth(), page.getHeight()].map((side) => Math.max(1, Math.round(side * scale)));
    const picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
    picture.eraseColor(Color.WHITE);
    page.render(picture, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
    page.close();
    renderer.close();
    const written = new java.io.ByteArrayOutputStream();
    picture.compress(Bitmap.CompressFormat.PNG, 100, written);
    picture.recycle();
    return fromJava(written);
  } catch {
    return null;
  } finally {
    opened?.close();
    copy.delete();
  }
}

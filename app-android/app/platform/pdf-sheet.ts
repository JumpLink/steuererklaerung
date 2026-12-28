/** The paper of `packages/invoice-pdf` on a phone: a `PdfDocument` of Android instead of cairo and Pango. */
import { fitted, INK, LETTER_SCALE, type Ink, type Sheet, type TextStyle } from "../../../packages/invoice-pdf/src/sheet.ts";
import { fromJava } from "../scan/bytes";

declare const android: any;
declare const java: any;

export const pdfRenderingAvailable = (): boolean => true;

const colorOf = (ink: Ink): number => {
  const [red, green, blue] = ink.map((part) => Math.round(part * 255));
  return android.graphics.Color.rgb(red, green, blue);
};

function letters({ size = 9, bold = false, color = INK.black }: TextStyle): any {
  const { Paint, Typeface } = android.graphics;
  const paint = new android.text.TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG | Paint.LINEAR_TEXT_FLAG);
  paint.setTextSize(size * LETTER_SCALE);
  paint.setTypeface(Typeface.create(Typeface.SANS_SERIF, bold ? Typeface.BOLD : Typeface.NORMAL));
  paint.setColor(colorOf(color));
  return paint;
}

/** Android lays text out in whole points, so the block may be a little wider than asked for. */
function blockOf(text: string, style: TextStyle): any {
  const { Layout, StaticLayout } = android.text;
  const paint = letters(style);
  const width = Math.ceil(style.width ?? Layout.getDesiredWidth(text, paint));
  const { ALIGN_NORMAL, ALIGN_OPPOSITE } = Layout.Alignment;
  return StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
    .setAlignment(style.align === "right" ? ALIGN_OPPOSITE : ALIGN_NORMAL)
    .setIncludePad(false)
    .build();
}

export function newSheet(width: number, height: number): Sheet {
  const { Paint, RectF, BitmapFactory } = android.graphics;
  const { PdfDocument } = android.graphics.pdf;
  const file = new PdfDocument();
  let pages = 0;
  let page: any = null;
  const canvas = (): any => {
    page ??= file.startPage(new PdfDocument.PageInfo.Builder(Math.round(width), Math.round(height), ++pages).create());
    return page.getCanvas();
  };
  const paint = (ink: Ink): any => {
    const made = new Paint();
    made.setColor(colorOf(ink));
    return made;
  };

  return {
    text(x, y, text, style = {}) {
      const block = blockOf(text, style);
      const on = canvas();
      on.save();
      // What the block is wider than asked for goes to the side the text does not start at.
      const wider = style.align === "right" && style.width != null ? block.getWidth() - style.width : 0;
      on.translate(x - wider, y);
      block.draw(on);
      on.restore();
      return block.getHeight();
    },
    measure(text, style = {}) {
      const block = blockOf(text, style);
      return { width: block.getWidth(), height: block.getHeight() };
    },
    line(fromX, toX, y) {
      const thin = paint(INK.line);
      thin.setStrokeWidth(0.5);
      canvas().drawLine(fromX, y, toX, y, thin);
    },
    boxes(boxes) {
      const black = paint(INK.black);
      for (const box of boxes) canvas().drawRect(box.x, box.y, box.x + box.width, box.y + box.height, black);
    },
    picture(path, room) {
      const picture = BitmapFactory.decodeFile(path);
      if (!picture) throw new Error("not a picture");
      const place = fitted(picture.getWidth(), picture.getHeight(), room);
      const target = new RectF(place.x, place.y, place.x + place.width, place.y + place.height);
      canvas().drawBitmap(picture, null, target, null);
    },
    endPage() {
      canvas();
      file.finishPage(page);
      page = null;
    },
    finish() {
      const written = new java.io.ByteArrayOutputStream();
      file.writeTo(written);
      file.close();
      return fromJava(written);
    },
  };
}

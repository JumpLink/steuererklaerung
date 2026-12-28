/**
 * The paper the documents of this package are drawn on. All lengths are PDF points, from the top left
 * corner of the page. `sheet-cairo.ts` is the paper of the desktop; the Android app has its own.
 */

export type Ink = readonly [red: number, green: number, blue: number];

export const INK = { black: [0, 0, 0], grey: [0.4, 0.4, 0.4], line: [0.75, 0.75, 0.75] } as const;

export interface TextStyle {
    /** In points at 96 dpi, as Pango counts: 9 becomes letters of 12 points. Default 9. */
    size?: number;
    bold?: boolean;
    /** Text wraps at this width; without one it stays on its line. */
    width?: number;
    align?: 'left' | 'right';
    color?: Ink;
}

export interface Box {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface Sheet {
    /** Draws `text` with its top left corner at `x`, `y` and tells how high it became. */
    text(x: number, y: number, text: string, style?: TextStyle): number;
    measure(text: string, style?: TextStyle): { width: number; height: number };
    /** A thin line across the page. */
    line(fromX: number, toX: number, y: number): void;
    /** Black boxes, for the modules of a QR code. */
    boxes(boxes: readonly Box[]): void;
    /** A PNG file in the top right corner of `room`, see {@link fitted}. Throws when it cannot be read. */
    picture(path: string, room: Box): void;
    endPage(): void;
    /** The PDF file. Every page must have ended. */
    finish(): Uint8Array;
}

export type NewSheet = (width: number, height: number) => Sheet;

/** The size Pango's points have in those of the PDF. */
export const LETTER_SCALE = 96 / 72;

/** Where a picture goes that is made smaller to fit in, but never larger than a point per pixel. */
export function fitted(width: number, height: number, room: Box): Box {
    const scale = Math.min(1, room.width / width, room.height / height);
    return { x: room.x + room.width - width * scale, y: room.y, width: width * scale, height: height * scale };
}

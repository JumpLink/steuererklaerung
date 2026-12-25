/** Put scanned pages into one PDF: a JPEG per page, and its text invisible on top, to search and copy. */

import type { Word } from './read-text.ts';

export interface PdfPage {
    /** In colour, as every encoder writes it. */
    jpeg: Uint8Array;
    /** Of the picture, in pixels. */
    width: number;
    height: number;
    words?: readonly Word[];
}

/** A4 in points. */
const A4 = { short: 595.28, long: 841.89 };
/** How far the sides of a photographed A4 page may be off. */
const A4_TOLERANCE = 0.06;
/** Any other paper has an unknown size; at this resolution a till receipt comes out about right. */
const DOTS_PER_INCH = 200;
/** The mean width of a Helvetica letter, in parts of the font size. */
const LETTER_WIDTH = 0.52;

export function pageSize(width: number, height: number): { width: number; height: number } {
    const upright = height >= width;
    const ratio = Math.max(width, height) / Math.min(width, height);
    if (Math.abs(ratio / Math.SQRT2 - 1) <= A4_TOLERANCE) {
        return upright ? { width: A4.short, height: A4.long } : { width: A4.long, height: A4.short };
    }
    const points = Math.min(72 / DOTS_PER_INCH, A4.long / Math.max(width, height));
    return { width: width * points, height: height * points };
}

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** Characters of WinAnsi that are not at the place Unicode has them. */
const WIN_ANSI: Record<string, number> = { '€': 0x80, '„': 0x84, '–': 0x96, '—': 0x97, '“': 0x93, '”': 0x94, '’': 0x92 };

function pdfText(text: string): string {
    const bytes = [...text].map((char) => WIN_ANSI[char] ?? (char.charCodeAt(0) < 256 ? char.charCodeAt(0) : 0x3f));
    return bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const short = (value: number): string => String(Math.round(value * 100) / 100);

function contentOf(page: PdfPage, size: { width: number; height: number }): string {
    const picture = `q ${short(size.width)} 0 0 ${short(size.height)} 0 0 cm /Page Do Q`;
    const words = (page.words ?? []).map(({ text, x, y, width, height }) => {
        const letters = Math.max(1, height * size.height);
        const stretch = Math.max(1, ((width * size.width) / (text.length * LETTER_WIDTH * letters)) * 100);
        const [left, bottom] = [x * size.width, size.height * (1 - y - height)];
        return `/Text ${short(letters)} Tf ${short(stretch)} Tz 1 0 0 1 ${short(left)} ${short(bottom)} Tm <${pdfText(`${text} `)}> Tj`;
    });
    return words.length ? `${picture}\nBT 3 Tr\n${words.join('\n')}\nET` : picture;
}

export function buildPdf(pages: readonly PdfPage[]): Uint8Array {
    if (pages.length === 0) throw new Error('A PDF needs at least one page.');
    const parts: Uint8Array[] = [];
    const offsets: number[] = [];
    let length = 0;
    const put = (part: Uint8Array): void => {
        parts.push(part);
        length += part.length;
    };
    const object = (body: string, stream?: Uint8Array): void => {
        offsets.push(length);
        put(latin1(`${offsets.length} 0 obj\n${body}\n`));
        if (stream) {
            put(latin1('stream\n'));
            put(stream);
            put(latin1('\nendstream\n'));
        }
        put(latin1('endobj\n'));
    };
    // The second line marks the file as binary (ISO 32000-1, 7.5.2).
    put(latin1('%PDF-1.5\n%\u00e2\u00e3\u00cf\u00d3\n'));
    const kids = pages.map((_page, i) => `${4 + i * 3} 0 R`).join(' ');
    object('<< /Type /Catalog /Pages 2 0 R >>');
    object(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
    object('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    pages.forEach((page, i) => {
        const size = pageSize(page.width, page.height);
        const content = latin1(contentOf(page, size));
        const [contentId, pictureId] = [5 + i * 3, 6 + i * 3];
        object(
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${short(size.width)} ${short(size.height)}] /Contents ${contentId} 0 R ` +
                `/Resources << /XObject << /Page ${pictureId} 0 R >> /Font << /Text 3 0 R >> >> >>`,
        );
        object(`<< /Length ${content.length} >>`, content);
        object(
            `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /BitsPerComponent 8 ` +
                `/ColorSpace /DeviceRGB /Filter /DCTDecode /Length ${page.jpeg.length} >>`,
            page.jpeg,
        );
    });
    const table = length;
    const rows = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
    put(latin1(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${rows}`));
    put(latin1(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`));
    const file = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
        file.set(part, at);
        at += part.length;
    }
    return file;
}

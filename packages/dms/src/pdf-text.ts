/**
 * The text of a PDF, read by pdf.js inside the program: no command line tool and no Poppler, which the Flatpak
 * runtime, macOS, Windows and Android do not have. Lines and columns stay where the page shows them, because forms
 * and invoices are read by their columns.
 */

interface TextPiece {
    str: string;
    /** `[a, b, c, d, x, y]`: the scale and rotation of the text, and where its baseline starts. */
    transform: number[];
    width: number;
}

interface PlacedText {
    text: string;
    x: number;
    /** Height of the middle of a capital letter: small line numbers stand higher than the words beside them. */
    middle: number;
    width: number;
    size: number;
}

/** Upper bound on pages read: an invoice's totals are on the first pages, a 400-page PDF is not one. */
const MAX_PAGES = 10;

/** Gaps between two pieces of text, in parts of the font size. */
const WORD_GAP = 0.12;
const COLUMN_GAP = 1.2;

/** Letters can have almost no width, and then every place is a billion columns away: no line is padded further. */
const MAX_COLUMN = 400;

/** Pieces belong to one line when their middles differ by less than this part of the larger font size. */
const SAME_LINE = 0.4;

export interface PdfTextOptions {
    maxPages?: number;
}

/** `null` when the file cannot be read; an empty text when the PDF has no text, as a scan. */
export async function extractPdfText(pdfBytes: Uint8Array, options: PdfTextOptions = {}): Promise<string | null> {
    try {
        const { getDocument, VerbosityLevel } = await import('unpdf/pdfjs');
        // pdf.js takes the buffer away from its owner, so it gets one of its own.
        const loading = getDocument({
            data: Uint8Array.from(pdfBytes),
            useSystemFonts: false,
            verbosity: VerbosityLevel.ERRORS,
        });
        try {
            const doc = await loading.promise;
            const pages: string[] = [];
            for (let n = 1; n <= Math.min(doc.numPages, options.maxPages ?? MAX_PAGES); n++) {
                const { items } = await (await doc.getPage(n)).getTextContent();
                pages.push(layOutText(items.filter((item): item is typeof item & TextPiece => 'str' in item)));
            }
            return pages.join('\n');
        } finally {
            await loading.destroy();
        }
    } catch {
        return null;
    }
}

function place({ str, transform: [a, b, , d, x, y], width }: TextPiece): PlacedText {
    const size = Math.hypot(a, b) || Math.abs(d) || 1;
    return { text: str, x, middle: y + 0.35 * size, width, size };
}

/** The lines of one page from top to bottom; a gap as wide as a column is at least two spaces. */
export function layOutText(pieces: readonly TextPiece[]): string {
    const upright = pieces.filter(({ str, transform: [a, b] }) => str.trim() !== '' && Math.abs(b) <= Math.abs(a));
    const placed = upright.map(place);
    if (placed.length === 0) return '';
    const letters = placed.reduce((sum, { text }) => sum + text.length, 0);
    const letterWidth = placed.reduce((sum, { width }) => sum + width, 0) / letters || 1;
    const left = Math.min(...placed.map(({ x }) => x));
    return linesOf(placed)
        .map((line) => layOutLine(line, left, letterWidth))
        .join('\n');
}

function linesOf(placed: readonly PlacedText[]): PlacedText[][] {
    const lines: PlacedText[][] = [];
    for (const piece of [...placed].sort((a, b) => b.middle - a.middle)) {
        const line = lines.at(-1);
        if (line && line[0].middle - piece.middle < SAME_LINE * Math.max(line[0].size, piece.size)) line.push(piece);
        else lines.push([piece]);
    }
    return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

function layOutLine(line: readonly PlacedText[], left: number, letterWidth: number): string {
    let out = '';
    let end = left;
    for (const { text, x, width, size } of line) {
        const gap = (x - end) / size;
        const column = Math.min(MAX_COLUMN, Math.round((x - left) / letterWidth));
        if (out === '') out = ' '.repeat(column);
        else if (gap >= COLUMN_GAP) out += ' '.repeat(Math.max(2, column - out.length));
        else if (gap >= WORD_GAP && !out.endsWith(' ') && !text.startsWith(' ')) out += ' ';
        out += text;
        end = x + width;
    }
    return out.trimEnd();
}

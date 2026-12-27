/**
 * What a receipt may be and what its fields mean: the file types, the size, the date of a fresh upload,
 * and the arithmetic of net, VAT and gross. Plain rules without a file or a store, so a form checks with
 * the same ones the storing (`actions/documents.ts`) refuses by.
 */

/**
 * Content types that may be stored — the ones a browser cannot execute script from.
 *
 * Deliberately an allowlist, not a blocklist of dangerous types: the set of things a browser will
 * happily run is open-ended, and a receipt is realistically a PDF or a photo.
 */
const ALLOWED_TYPES = new Set([
    'application/pdf',
    'application/xml',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
]);

const EXT_TO_MIME: Record<string, string> = {
    pdf: 'application/pdf',
    xml: 'application/xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
};

/** The file patterns a picker should offer, derived from the same allowlist. */
export const RECEIPT_PATTERNS = ['*.pdf', '*.xml', '*.png', '*.jpg', '*.jpeg', '*.webp', '*.gif'];

/** Human list of the accepted formats, for an error message or a dialog subtitle. */
export const RECEIPT_FORMATS_LABEL = 'PDF, XML (E-Rechnung), PNG, JPEG, WebP oder GIF';

/**
 * Resolve an upload's effective content type: the declared MIME if it is allowed, else the
 * extension. `null` means "not storable" — the caller must refuse rather than guess.
 */
export function effectiveReceiptType(mime: string | undefined, filename: string | undefined): string | null {
    const declared = (mime ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase()
        .replace(/^text\/xml$/, 'application/xml');
    if (ALLOWED_TYPES.has(declared)) return declared;
    const ext = /\.([a-zA-Z0-9]+)$/.exec(filename ?? '')?.[1]?.toLowerCase();
    return ext && EXT_TO_MIME[ext] ? EXT_TO_MIME[ext] : null;
}

/**
 * Largest receipt we accept, in bytes.
 *
 * The web transport carried a base64 cap (~22 MB of encoded text); the real limit is about the file,
 * so it belongs here in bytes and the transport can derive its own from it. A scanned multi-page
 * invoice is comfortably under this; anything far above it is a scan setting, not a receipt.
 */
export const MAX_RECEIPT_BYTES = 16 * 1024 * 1024;

/**
 * The date an un-analysed upload gets.
 *
 * Today, unless the user is looking at a different year — then the last day of that year, so the
 * receipt appears in the list they added it to instead of silently landing in a year they are not
 * looking at. The AI (or a manual edit) replaces it with the real invoice date later.
 */
export function uploadDate(viewYear: number | undefined, today: string): string {
    if (!viewYear || Number(today.slice(0, 4)) === viewYear) return today;
    return `${viewYear}-12-31`;
}

/**
 * The fields a human fills in when no AI extracted them.
 *
 * `undefined` means "leave as it is"; `null` means "clear it". Without that distinction a dialog
 * that shows a subset of the fields would silently wipe every field it does not show.
 */
export interface ReceiptMetadataInput {
    title?: string | null;
    correspondent?: string | null;
    invoiceNumber?: string | null;
    /** Document date (YYYY-MM-DD) — the date the period filter and the EÜR use. */
    created?: string | null;
    direction?: 'incoming' | 'outgoing' | null;
    documentType?: string | null;
    /** Booking category (SKR03 label). */
    category?: string | null;
    net?: number | null;
    vat?: number | null;
    gross?: number | null;
}

/** German VAT rates, for the derive helper and a rate picker. */
export const VAT_RATES = [0, 0.07, 0.19] as const;

/** Round to cents the way money has to be rounded before it is compared. */
function cents(value: number): number {
    return Math.round(value * 100) / 100;
}

/**
 * Fill in whichever of net / VAT / gross is missing, when two of them are known.
 *
 * This is the part a human should not have to do. `rate` lets a single figure be completed: gross
 * plus 19 % yields the other two, which is how a receipt is actually read — the gross is the number
 * printed largest.
 *
 * Returns the input unchanged when it cannot be completed; it never guesses from one figure alone
 * without a rate.
 */
export function deriveAmounts(
    amounts: { net?: number | null; vat?: number | null; gross?: number | null },
    rate?: number,
): { net: number | null; vat: number | null; gross: number | null } {
    const net = amounts.net ?? null;
    const vat = amounts.vat ?? null;
    const gross = amounts.gross ?? null;

    if (net != null && vat != null && gross == null) return { net, vat, gross: cents(net + vat) };
    if (net != null && gross != null && vat == null) return { net, vat: cents(gross - net), gross };
    if (vat != null && gross != null && net == null) return { net: cents(gross - vat), vat, gross };

    if (rate != null && rate >= 0) {
        if (gross != null && net == null && vat == null) {
            const derivedNet = cents(gross / (1 + rate));
            return { net: derivedNet, vat: cents(gross - derivedNet), gross };
        }
        if (net != null && gross == null && vat == null) {
            const derivedVat = cents(net * rate);
            return { net, vat: derivedVat, gross: cents(net + derivedVat) };
        }
    }
    return { net, vat, gross };
}

/**
 * Problems that must be shown BEFORE writing, each phrased for the person who typed it.
 *
 * The arithmetic check is the load-bearing one: a receipt whose net and VAT do not add up to its
 * gross feeds a wrong Vorsteuer figure into the USt-Voranmeldung, and nothing downstream will
 * notice. Two cents of tolerance, because a real invoice rounds per line and the sum can legitimately
 * miss the product by a cent.
 */
export function validateReceiptMetadata(input: ReceiptMetadataInput): string[] {
    const problems: string[] = [];

    if (input.created != null && input.created !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(input.created)) {
        problems.push('Datum muss im Format JJJJ-MM-TT stehen.');
    }
    for (const [label, value] of [
        ['Netto', input.net],
        ['USt', input.vat],
        ['Brutto', input.gross],
    ] as const) {
        if (value != null && !Number.isFinite(value)) problems.push(`${label} ist keine Zahl.`);
    }

    const { net, vat, gross } = input;
    if (net != null && vat != null && gross != null && Number.isFinite(net + vat + gross)) {
        if (Math.abs(cents(net + vat) - cents(gross)) > 0.02) {
            problems.push(
                `Netto + USt (${cents(net + vat).toFixed(2)}) passt nicht zum Brutto (${cents(gross).toFixed(2)}).`,
            );
        }
    }
    return problems;
}

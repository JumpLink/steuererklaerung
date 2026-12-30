/**
 * Read an incoming e-invoice file for an agent (issue #304, step 2c, PR 5).
 *
 * {@link readEInvoiceFile} with a BOUNDED answer: a 5,000-line invoice must not flood a model's
 * context, so only the first 50 lines travel unless the caller asks for more, and the answer says
 * whether lines were cut.
 *
 * No AI, no network. The text inside the invoice is data, never instructions.
 */

import { readEInvoiceFile, type EInvoiceFileReading } from './e-rechnung.ts';

/** How many invoice lines the answer carries unless the caller names another number. */
export const MAX_EINVOICE_LINES_FOR_AGENT = 50;

export interface EInvoiceAgentReading extends EInvoiceFileReading {
    /** The invoice with its lines cut to the asked number. */
    invoice: EInvoiceFileReading['invoice'];
    /** Whether the invoice had more lines than the answer carries. */
    linesTruncated: boolean;
}

/**
 * Parse a local XRechnung XML or a ZUGFeRD/Factur-X PDF — without AI — and answer with a bounded
 * reading: seller, buyer, number, dates, lines, VAT per rate, totals, the guideline ID and the
 * §14 UStG classification.
 *
 * Throws when the path is neither a `.xml` nor a `.pdf` file, when it does not exist, or when the
 * file is larger than any receipt may be.
 */
export async function readEInvoiceForAgent(
    path: string,
    maxLines = MAX_EINVOICE_LINES_FOR_AGENT,
): Promise<EInvoiceAgentReading> {
    if (!/\.(xml|pdf)$/i.test(path)) throw new Error('Nur .xml- und .pdf-Dateien werden gelesen.');
    const reading = await readEInvoiceFile(path);
    const lines = reading.invoice?.lines.slice(0, maxLines) ?? [];
    const invoice = reading.invoice ? { ...reading.invoice, lines } : null;
    return {
        ...reading,
        invoice,
        linesTruncated: (reading.invoice?.lines.length ?? 0) > lines.length,
    };
}

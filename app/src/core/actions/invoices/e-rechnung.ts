/**
 * Read an incoming e-invoice file (XRechnung XML or ZUGFeRD/Factur-X PDF) from disk — the action
 * behind the catalog action `read_e_invoice`. No AI, no network.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { extractPdfText } from '@steuererklaerung/dms';
import { MAX_RECEIPT_BYTES } from '../../lib/receipts.ts';
import { readEInvoiceWithText, type EInvoiceReading } from '../../invoices/e-rechnung/index.ts';

export interface EInvoiceFileReading extends EInvoiceReading {
    file: string;
    sizeBytes: number;
}

/** Throws a German message when the file is missing, not a file, or larger than any receipt may be. */
export async function readEInvoiceFile(path: string): Promise<EInvoiceFileReading> {
    if (!existsSync(path)) throw new Error(`Datei nicht gefunden: ${path}`);
    const stat = statSync(path);
    if (!stat.isFile()) throw new Error(`Keine reguläre Datei: ${path}`);
    if (stat.size > MAX_RECEIPT_BYTES) {
        throw new Error(`Datei zu groß (max. ${Math.round(MAX_RECEIPT_BYTES / (1024 * 1024))} MB).`);
    }
    const reading = await readEInvoiceWithText(readFileSync(path), extractPdfText);
    return { file: basename(path), sizeBytes: stat.size, ...reading };
}

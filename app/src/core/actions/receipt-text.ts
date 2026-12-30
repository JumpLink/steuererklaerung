/** The text of a stored receipt, and what it says about the amount and the date. */

import { extractPdfText, type DmsProvider } from '@steuererklaerung/dms';

import { localDay } from '../lib/dates.ts';
import { suggestFromText, type ReceiptSuggestion } from '../lib/receipt-text.ts';

/** The text somebody read before (the scanner, Paperless), else the text layer of the PDF. */
export async function receiptText(provider: DmsProvider, id: string): Promise<string | null> {
    const known = provider.getText ? await provider.getText(id) : (await provider.get(id))?.ocrText;
    if (known?.trim()) return known;
    const file = await provider.getFile?.(id);
    if (file?.mimeType !== 'application/pdf') return null;
    return (await extractPdfText(file.bytes))?.trim() || null;
}

export async function suggestReceiptDetails(provider: DmsProvider, id: string): Promise<ReceiptSuggestion> {
    return suggestFromText((await receiptText(provider, id)) ?? '', localDay(new Date()));
}

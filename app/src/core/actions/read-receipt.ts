/** Let the person's AI read a receipt of the built-in DMS: the sender, the number, the date and the amounts. */

import { z } from 'zod';
import {
    applyExtraction,
    extractPdfText,
    type AnalyzeResult,
    type DmsDocument,
    type DmsProvider,
    type ExtractedMeta,
} from '@steuererklaerung/dms';
import { normalizeDateValue } from '@steuererklaerung/shared';

import { completeJson, getLLMProvider } from '../clients/llm/index.ts';
import { assistantOffMessage, isAssistantEnabled } from '../config/assistant-preference.ts';
import { DEFAULTS } from '../constants.ts';
import { absent, lenientNumber, optionalText } from '../lib/ai-schema.ts';
import { _ } from '../lib/i18n.ts';
import { RECEIPT_READING_SYSTEM_PROMPT } from '../lib/prompts.ts';

const ReceiptSchema = z.object({
    invoiceNumber: optionalText(),
    date: optionalText(),
    correspondent: optionalText(),
    net: lenientNumber(),
    gross: lenientNumber(),
    vat: lenientNumber(),
    direction: z.preprocess(absent, z.enum(['incoming', 'outgoing']).optional().catch(undefined)),
});

/** The text somebody read before (the scanner), else the text layer of the PDF. */
async function textOf(provider: DmsProvider, doc: DmsDocument): Promise<string | null> {
    if (doc.ocrText?.trim()) return doc.ocrText;
    const file = await provider.getFile?.(doc.id);
    if (file?.mimeType !== 'application/pdf') return null;
    return (await extractPdfText(file.bytes))?.trim() || null;
}

async function read(text: string): Promise<ExtractedMeta> {
    const { value } = await completeJson(getLLMProvider(), {
        system: RECEIPT_READING_SYSTEM_PROMPT,
        user: text.slice(0, DEFAULTS.LLM_MAX_CONTENT_LENGTH),
        maxTokens: 512,
        schema: ReceiptSchema,
    });
    return {
        invoiceNumber: value.invoiceNumber ?? null,
        date: (value.date && normalizeDateValue(value.date)) || null,
        correspondent: value.correspondent ?? null,
        net: value.net ?? null,
        gross: value.gross ?? null,
        vat: value.vat ?? null,
        direction: value.direction ?? null,
    };
}

/** What the AI finds only fills what no Dokumentregel set: the fields of the receipt's rule origin stay. */
export async function analyzeReceipt(provider: DmsProvider, id: string): Promise<AnalyzeResult> {
    if (!isAssistantEnabled()) throw new Error(assistantOffMessage());
    const doc = await provider.get(id);
    if (!doc) throw new Error(_('The document no longer exists.'));
    const text = await textOf(provider, doc);
    if (!text)
        throw new Error(_('This receipt has no text to read. Take it in with the scanner, which reads the text.'));
    return applyExtraction(provider, id, await read(text), doc.ruleOrigin?.fields);
}

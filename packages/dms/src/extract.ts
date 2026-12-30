/**
 * What somebody read out of a receipt (the person's AI, see the app's `readReceipt`), taken into the built-in DMS,
 * and the bookings it may belong to.
 */

import { shiftDate } from '@steuererklaerung/shared';
import { searchTransactions } from '@steuererklaerung/store';
import type { DmsProvider, DmsDocument } from './types.ts';

/** The fields of a receipt; `null` where it does not say. */
export interface ExtractedMeta {
    invoiceNumber: string | null;
    date: string | null;
    correspondent: string | null;
    net: number | null;
    gross: number | null;
    vat: number | null;
    direction: 'incoming' | 'outgoing' | null;
}

/** What was read as metadata of the document. What the receipt does not state is left as it is. */
export function extractionToMeta({ date, ...rest }: ExtractedMeta): Partial<DmsDocument> {
    const stated = Object.entries({ ...rest, created: date }).filter(([, value]) => value !== null);
    return Object.fromEntries(stated) as Partial<DmsDocument>;
}

/** A candidate store transaction the receipt could be booked against. */
export interface MatchCandidate {
    id: string;
    bookingDate: string;
    amount: number;
    counterparty?: string;
}

/**
 * Propose store transactions to link, by gross amount within a date window around the
 * receipt date. Pure ranking over the store — the user confirms the actual link.
 */
export function proposeTransactionLinks(
    meta: ExtractedMeta,
    opts: { maxDayGap?: number; tolerance?: number } = {},
): MatchCandidate[] {
    if (meta.gross == null || !meta.date) return [];
    const gap = opts.maxDayGap ?? 45;
    const tol = opts.tolerance ?? 0.02;
    const target = Math.abs(meta.gross);
    const from = shiftDate(meta.date, -gap);
    const to = shiftDate(meta.date, gap);
    return searchTransactions({ from, to })
        .transactions.filter((t) => Math.abs(Math.abs(t.amount) - target) <= Math.max(0.01, target * tol))
        .sort((a, b) => Math.abs(Math.abs(a.amount) - target) - Math.abs(Math.abs(b.amount) - target))
        .slice(0, 5)
        .map((t) => ({ id: t.id, bookingDate: t.bookingDate, amount: t.amount, counterparty: t.counterparty }));
}

export interface AnalyzeResult {
    metadata: ExtractedMeta;
    candidates: MatchCandidate[];
}

/**
 * Persist what was read onto a document. `keep` names fields something else already decided (a
 * Dokumentregel): they are held back, so the AI fills what is left open and never overwrites what a rule set.
 */
export async function applyExtraction(
    provider: DmsProvider,
    docId: string,
    metadata: ExtractedMeta,
    keep: readonly (keyof DmsDocument)[] = [],
): Promise<AnalyzeResult> {
    if (!provider.setMetadata) throw new Error('Dieser DMS-Provider unterstützt keine KI-Analyse.');
    const meta = extractionToMeta(metadata);
    for (const key of keep) delete meta[key];
    await provider.setMetadata(docId, meta);
    return { metadata, candidates: proposeTransactionLinks(metadata) };
}

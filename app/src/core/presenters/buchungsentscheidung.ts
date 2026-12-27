/** One booking behind a tax figure: what was decided about it, its receipt, and the categories to choose from. */

import { getDocument, getStringField } from '@steuererklaerung/paperless';
import type { ClassificationRecord, DecisionLogEntry } from '@steuererklaerung/store/model';
import { getClassificationDecision, getDecisionLog } from '../actions/classifications.ts';
import { createAppContext } from '../context.ts';
import type { PresenterSession } from './session.ts';
import type { EntityModel } from './workspace.ts';

/** What the booking page says about the linked receipt. */
export interface ReceiptMeta {
    documentId: number;
    title: string | null;
    correspondent: string | null;
    /** The AI note, a custom field of Paperless; null with the built-in store or when unset. */
    aiNote: string | null;
}

export interface BookingDecision {
    /** The EÜR categories of the year, the options for another one. */
    categories: string[];
    decision: ClassificationRecord | null;
    /** Every decision about the booking, oldest first. */
    log: DecisionLogEntry[];
    receipt: ReceiptMeta | null;
}

/** The distinct EÜR categories of the year, income and expenses, from the shared aggregate. */
export async function loadEuerCategories(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
): Promise<string[]> {
    const agg = await session.aggregate(entity, year);
    const labels = [...agg.income, ...agg.expenses].map((c) => c.category);
    return [...new Set(labels)].sort((a, b) => a.localeCompare(b, 'de'));
}

/** What a receipt says about itself. One that cannot be read leaves its fields empty, not the page. */
async function loadReceiptMeta(
    session: PresenterSession,
    entity: EntityModel,
    documentId: number,
): Promise<ReceiptMeta> {
    const dms = session.dms(entity);
    const [doc, aiNote] = await Promise.all([
        dms.get(String(documentId)).catch(() => null),
        dms.kind === 'paperless' ? loadAiNote(documentId).catch(() => null) : null,
    ]);
    return { documentId, title: doc?.title ?? null, correspondent: doc?.correspondent ?? null, aiNote };
}

async function loadAiNote(documentId: number): Promise<string | null> {
    const fieldId = createAppContext().config.custom_field_ids?.ai_note ?? 0;
    if (fieldId <= 0) return null;
    return getStringField(await getDocument(documentId), fieldId) || null;
}

export async function loadBookingDecision(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
    transactionId: string,
    documentId: number | null,
): Promise<BookingDecision> {
    const [categories, receipt] = await Promise.all([
        loadEuerCategories(session, entity, year),
        documentId == null ? null : loadReceiptMeta(session, entity, documentId),
    ]);
    return {
        categories,
        receipt,
        decision: getClassificationDecision(transactionId),
        log: getDecisionLog(transactionId),
    };
}

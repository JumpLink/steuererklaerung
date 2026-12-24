/**
 * Paperless → Qonto in bulk: every document that has a Qonto transaction but no attachment there yet
 * is uploaded as the receipt of its transaction.
 */

import { fetchPagesUntil, hasSyncField, isDocInDateRange, listDocuments } from '@steuererklaerung/paperless';
import { loadPaperlessConfig } from '../../config/index.ts';
import { configMissingError } from '../../lib/errors.ts';
import { pushDocumentToQonto } from './cross-system.ts';

export interface PushDocumentsParams {
    dryRun?: boolean;
    /** Only transactions settled in this range (YYYY-MM-DD, inclusive). */
    settledFrom?: string;
    settledTo?: string;
    limit?: number;
}

export interface PushDocumentsResult {
    dryRun: boolean;
    uploaded: number;
    errors: number;
    details: Array<{ documentId: number; outcome: 'uploaded' | 'would_upload' | 'error'; message: string }>;
}

/** Upload the receipts Qonto lacks. One that fails is reported, and the others go on. */
export async function pushDocumentsToQonto(params: PushDocumentsParams = {}): Promise<PushDocumentsResult> {
    const { settledFrom, settledTo, limit } = params;
    const dryRun = params.dryRun === true;
    const cf = loadPaperlessConfig().custom_field_ids;
    if (!cf.qonto_transaction_id) configMissingError('custom_field_ids.qonto_transaction_id');
    if (!cf.qonto_attachment_id) configMissingError('custom_field_ids.qonto_attachment_id');

    // Collected first: an upload takes its document out of the list, and the pages would shift.
    const candidates = await fetchPagesUntil(
        (page, pageSize) => listDocuments({ page, page_size: pageSize }),
        (doc) =>
            hasSyncField(doc, cf.qonto_transaction_id) &&
            !hasSyncField(doc, cf.qonto_attachment_id) &&
            isDocInDateRange(doc, cf.qonto_settled_at, settledFrom, settledTo),
        limit,
    );

    const details: PushDocumentsResult['details'] = [];
    for (const { id } of candidates) {
        try {
            const { message } = await pushDocumentToQonto(id, { dryRun });
            details.push({ documentId: id, outcome: dryRun ? 'would_upload' : 'uploaded', message });
        } catch (err) {
            details.push({
                documentId: id,
                outcome: 'error',
                message: err instanceof Error ? err.message : String(err),
            });
        }
    }
    const count = (outcome: string): number => details.filter((d) => d.outcome === outcome).length;
    return { dryRun, uploaded: count('uploaded'), errors: count('error'), details };
}

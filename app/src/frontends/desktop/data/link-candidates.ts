/** Recording which receipt belongs to a booking. */

import { runAction } from '../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../entities.ts';
import { appSession } from './session.ts';

/** Link a document to a store transaction; resolves to the document's resulting linked-tx set. */
export async function linkDocument(
    entity: AppEntity,
    documentId: string,
    txId: string,
): Promise<{ documentId: string; linkedTxIds: string[] }> {
    const result = (await runAction(
        'link_document_to_transaction',
        { entityId: entity.id, documentId, txId },
        { origin: 'desktop' },
    )) as { documentId: string; linkedTxIds: string[] };
    // The receipt leaves the Eingang, and the booking now follows it, which can move the EÜR and the VAT.
    appSession().invalidate(entity.id);
    return result;
}

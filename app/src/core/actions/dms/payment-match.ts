/**
 * The bank payment of a document (issue #304, step 2c, PR 4): the ranked transactions that could be
 * the payment, next to the document's own payment status.
 *
 * This was the logic of the hand-written `match_payment` MCP tool. Read-only — the caller
 * decides, then sets the status with `setPaymentStatus`.
 */

import { resolveEntityDms, suggestTransactionLinksForDocument } from '../link-candidates.ts';
import { _, fmt } from '../../lib/i18n.ts';

export async function matchPaymentForDocument(entityId: string, documentId: string) {
    const { provider } = resolveEntityDms(entityId);
    const doc = await provider.get(documentId);
    if (!doc) throw new Error(fmt(_('Document {id} was not found.'), { id: documentId }));
    const candidates = await suggestTransactionLinksForDocument(entityId, documentId);
    return {
        documentId,
        paymentStatus: doc.paymentStatus ?? null,
        linkedTxIds: doc.linkedTxIds,
        candidates,
    };
}

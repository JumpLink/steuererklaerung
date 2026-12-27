/** The decisions on an incoming payment that may refund an earlier debit, through the command layer. */

import { runAction } from '../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../entities.ts';
import { appSession } from './session.ts';

/** One incoming payment and the debit it may refund. */
export interface RefundPair {
    entity: AppEntity;
    year: number;
    txId: string;
    originalId: string;
}

async function decide(action: string, { entity, year, txId, originalId }: RefundPair): Promise<void> {
    await runAction(
        action,
        { entityId: entity.id, year, transactionId: txId, originalTransactionId: originalId },
        { origin: 'desktop' },
    );
    appSession().invalidate(entity.id);
}

/** „Ja": the refund inherits category and VAT rate of the debit. */
export const linkRefund = (pair: RefundPair): Promise<void> => decide('link_refund', pair);

/** „Nein": this debit is not offered for the refund again. */
export const rejectRefundCandidate = (pair: RefundPair): Promise<void> => decide('reject_refund_candidate', pair);

/**
 * Deciding what a booking is booked as. A decision and dropping the entity's cached EÜR belong together:
 * without the second, the number a person has just corrected would not move.
 */

import type { ClassificationRecord } from '@steuererklaerung/store/model';
import type { ClassificationDecisionInput } from '../../../core/actions/classifications.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../entities.ts';
import { appSession } from './session.ts';

/** Record a decision (another category, a reason, an accepted AI note); returns the stored record. */
export async function saveDecision(
    entity: AppEntity,
    input: ClassificationDecisionInput,
): Promise<ClassificationRecord> {
    const record = (await runAction('record_classification_decision', input, {
        origin: 'desktop',
    })) as ClassificationRecord;
    appSession().invalidate(entity.id);
    return record;
}

/** Take back a manual reclassification: the booking follows its receipt or the rule again. */
export async function removeDecision(txId: string): Promise<boolean> {
    return (await runAction(
        'remove_classification_decision',
        { transactionId: txId },
        { origin: 'desktop' },
    )) as boolean;
}

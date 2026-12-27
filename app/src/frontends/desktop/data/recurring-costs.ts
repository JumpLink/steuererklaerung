/** The person's decision on a series of recurring costs, through the command layer. */

import { runAction } from '../../../core/commands/catalog/run.ts';
import type { LkEntscheidungInput } from '../../../core/presenters/laufende-kosten.ts';
import type { AppEntity } from '../entities.ts';
import { appSession } from './session.ts';

/** The core speaks German here, the action English. */
const STATUS = { bestaetigt: 'confirmed', abgelehnt: 'refused', beendet: 'ended', vorschlag: 'proposal' } as const;
const INTERVAL = {
    monatlich: 'monthly',
    vierteljaehrlich: 'quarterly',
    halbjaehrlich: 'half-yearly',
    jaehrlich: 'yearly',
} as const;

export async function decideRecurringCost(entity: AppEntity, key: string, e: LkEntscheidungInput): Promise<void> {
    const correction =
        e.status === 'bestaetigt' ? { interval: e.abstand && INTERVAL[e.abstand], amount: e.betrag ?? undefined } : {};
    await runAction(
        'decide_recurring_cost',
        { entityId: entity.id, key, status: STATUS[e.status], ...correction },
        { origin: 'desktop' },
    );
    appSession().invalidate(entity.id);
}

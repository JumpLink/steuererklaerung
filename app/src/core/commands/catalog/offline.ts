/** What the `offline` actions of the catalog need to run twice with the same result (ADR 0006, step 3b). */

import { getInvoiceCapabilities } from '../../actions/outgoing-invoices.ts';
import { currentTracking } from '../../actions/time.ts';
import type { ActionPrecondition } from '../registry.ts';

export const TIME_ENTRY: ActionPrecondition = { table: 'time_entries', key: [{ column: 'id', input: 'id' }] };
export const OWN_INVOICE: ActionPrecondition = { table: 'invoices', key: [{ column: 'id', input: 'id' }] };

/** Drafts of the app's own invoicing are in the books; Qonto's are not, so they need the main device. */
export function ownInvoicing(input: { entityId: string; withTime?: unknown }): boolean {
    // The open hours are read when it runs, so the lines could differ from the ones shown here.
    return input.withTime === undefined && getInvoiceCapabilities(input.entityId).providerType === 'self';
}

export function stampStart<T extends { startedAt?: string }>(input: T, now: Date): T {
    return { ...input, startedAt: input.startedAt ?? now.toISOString() };
}

/** "The running entry" and "now" are other ones by the time the main device hears of it. */
export function stampStop<T extends { entityId: string; id?: string; endedAt?: string }>(input: T, now: Date): T {
    return {
        ...input,
        id: input.id ?? currentTracking(input.entityId)?.id,
        endedAt: input.endedAt ?? now.toISOString(),
    };
}

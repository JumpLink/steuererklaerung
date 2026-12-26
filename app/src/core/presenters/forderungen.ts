/** What the open claims page reads; `core/invoices/forderungen.ts` has the rules and words for it. */

import { type ForderungenUebersicht, loadForderungen } from '../actions/forderungen.ts';
import { invoicingBlock } from '../invoices/backend-gate.ts';

export type { ForderungenUebersicht };

/** The claims of an entity, or why it cannot have any. */
export type ClaimsPage = { block: string } | { block: null; claims: ForderungenUebersicht };

export async function loadClaimsPage(entityId: string): Promise<ClaimsPage> {
    const block = invoicingBlock(entityId);
    return block ? { block } : { block: null, claims: await loadForderungen(entityId) };
}

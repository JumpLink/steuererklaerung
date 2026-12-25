/**
 * Deleting a receipt that should never have been stored: the wrong file, a duplicate, a test.
 *
 * A receipt that belongs to anything stays, and so does one dated in a locked year: business receipts
 * have to be kept. The person removes the link first, so nothing loses its proof along the way. The
 * built-in DMS deletes for good, Paperless moves the document to its trash.
 */

import type { DmsProvider } from '@steuererklaerung/dms';
import {
    documentUse,
    getPeriodStatus,
    ledgerDbExists,
    ledgerEntityForWorkspaceEntity,
    type DocumentUse,
} from '@steuererklaerung/store';

import { _, fmt } from '../lib/i18n.ts';
import { withLedger } from './ledger-scope.ts';

function useText(use: DocumentUse): string {
    switch (use) {
        case 'invoice':
            return _('This is the archived file of an outgoing invoice. It cannot be deleted.');
        case 'filing':
            return _('This receipt belongs to a tax return. Remove it there first.');
        case 'contract':
            return _('This receipt belongs to a contract. Remove it there first.');
        case 'assessment':
            return _('This receipt is the proof of a tax assessment. It cannot be deleted.');
        case 'booking':
            return _('This receipt belongs to a transaction. Remove the link first.');
    }
}

function assertDeletable(entityId: string, dms: 'builtin' | 'paperless', id: string, created: string | null): void {
    if (!ledgerDbExists()) return;
    withLedger((db) => {
        const use = documentUse(db, dms, id);
        if (use) throw new Error(useText(use));
        const ledgerEntity = ledgerEntityForWorkspaceEntity(entityId);
        const year = Number(created?.slice(0, 4));
        if (ledgerEntity && year && getPeriodStatus(db, ledgerEntity, year) === 'locked') {
            throw new Error(fmt(_('The year {year} is locked. Its receipts have to be kept.'), { year }));
        }
    });
}

/** `restorable`: the document lies in the trash of the DMS and can be brought back from there. */
export interface DeletedReceipt {
    id: string;
    title: string | null;
    restorable: boolean;
}

export async function deleteReceipt(provider: DmsProvider, entityId: string, id: string): Promise<DeletedReceipt> {
    if (!provider.remove) throw new Error(_('This document source cannot delete receipts.'));
    const doc = await provider.get(id);
    if (!doc) throw new Error(fmt(_('There is no receipt {id}.'), { id }));
    if (doc.linkedTxIds.length > 0) throw new Error(useText('booking'));
    assertDeletable(entityId, provider.kind, id, doc.created);
    await provider.remove(id);
    return { id, title: doc.title, restorable: provider.kind === 'paperless' };
}

/**
 * Beleg-Eingang confirm/undo + "Automatisch zuordnen" for the native app — thin wrappers over the
 * shared core actions that pair every write with the session cache drop (write + invalidate are
 * inseparable, or the queue and every derived tax figure go stale). Views call THESE, never core.
 *
 * Every write goes through the command layer (`runAction`), so each of them leaves a journal row
 * with the desktop's origin — and the same name a CLI or a secondary would use.
 */

import type { BelegConfirmInput, BelegConfirmResult, BelegConfirmUndo } from '../../../core/actions/beleg-review.ts';
import type { AutoLinkRunResult } from '../../../core/actions/auto-link-belege.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { appSession } from './session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';

export type { BelegConfirmResult, BelegConfirmUndo } from '../../../core/actions/beleg-review.ts';
export type { AutoLinkRunResult } from '../../../core/actions/auto-link-belege.ts';

/** Confirm one receipt against one booking (link + decision + document mark-up) and drop the caches.
 *  Invalidation runs in `finally`: the core action writes the link FIRST, so even a failed confirm
 *  may have changed the DMS — a spurious cache drop is cheap, a missed one shows stale figures. */
export async function confirmBeleg(
    entity: AppEntity,
    input: Omit<BelegConfirmInput, 'entityId'>,
): Promise<BelegConfirmResult> {
    try {
        return (await runAction(
            'confirm_beleg_decision',
            { ...input, entityId: entity.id },
            { origin: 'desktop' },
        )) as BelegConfirmResult;
    } finally {
        appSession().invalidate(entity.id);
    }
}

/** Take one confirm back (the Undo-Toast write) and drop the caches (finally — see confirmBeleg). */
export async function undoConfirmBeleg(entity: AppEntity, undo: BelegConfirmUndo): Promise<void> {
    try {
        await runAction('undo_beleg_confirmation', undo, { origin: 'desktop' });
    } finally {
        appSession().invalidate(entity.id);
    }
}

/** Auto-link the given gap bookings; a real run (not dry-run) that linked anything drops the caches. */
export async function runAutoLink(entity: AppEntity, txIds: string[], dryRun: boolean): Promise<AutoLinkRunResult> {
    const result = (await runAction(
        'auto_link_offene_belege',
        { entityId: entity.id, txIds, dryRun },
        { origin: 'desktop' },
    )) as AutoLinkRunResult;
    if (!dryRun && result.linked > 0) appSession().invalidate(entity.id);
    return result;
}

/**
 * Take a whole auto-link run back (the batch Undo-Toast): unlink every written pair, drop caches.
 * A failing pair does NOT abort the rest (mirroring the forward write loop) — the failures are
 * returned so the caller can report which links could not be reverted.
 */
export async function undoAutoLink(
    entity: AppEntity,
    pairs: Array<{ documentId: string; txId: string }>,
): Promise<Array<{ documentId: string; txId: string; message: string }>> {
    const failed: Array<{ documentId: string; txId: string; message: string }> = [];
    try {
        for (const p of pairs) {
            try {
                await runAction(
                    'unlink_document_from_transaction',
                    { entityId: entity.id, documentId: p.documentId, txId: p.txId },
                    { origin: 'desktop' },
                );
            } catch (err) {
                failed.push({ ...p, message: errorText(err) });
            }
        }
    } finally {
        appSession().invalidate(entity.id);
    }
    return failed;
}

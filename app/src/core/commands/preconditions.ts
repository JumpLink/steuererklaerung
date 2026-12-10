/**
 * The preconditions of a command (ADR 0006 point 7, step 1c): the rows the issuing device read
 * and expects to find unchanged.
 *
 * A device reads a row, decides what to change and sends the change with the hash it saw. Between
 * the read and the write somebody else may have changed the same row. The precondition catches
 * that: the primary compares the hash the device sent with the hash of the row as it is NOW, and
 * refuses the write when they differ.
 *
 * ## What a conflict answers
 *
 * A conflict does not merely say "no". It says WHICH row changed, what the device expected, what
 * the row looks like NOW, and carries the current row itself — so the caller can see what it has
 * to merge against instead of guessing from a hash.
 *
 * ## Where the check happens
 *
 *   - A `local` action: INSIDE its transaction, right after BEGIN, on the same db. The check and
 *     the write then see the same snapshot: no other writer can slip in between them.
 *   - An `external` action: in a short read BEFORE the action runs. The action may hold a network
 *     call, and the ledger's write lock must not be held across such a wait — so the check and
 *     the write are two moments, and a row can change between them. ADR 0006 § 14 fixes this
 *     properly, with two phases (prepare, then commit).
 *
 * ## "Accepted with change" is NOT here
 *
 * When the row changed but the change can be merged (two devices changed different fields), the
 * right answer is to apply the change anyway and record BOTH versions. That belongs to the sync
 * merge of ADR 0006 § 14 — it needs the sync's three-way merge, not a hash compare. Until then a
 * conflict is a conflict: the caller re-reads the row and sends the command again.
 */

import { rowState, type LedgerDatabase } from '@steuererklaerung/store';

import type { CommandPrecondition } from './envelope.ts';

/** One row whose hash did not match what the command expected. */
export interface PreconditionConflict {
    /** The table the precondition named. */
    table: string;
    /** The row's key — one value, or several for a composite key. */
    key: string | Record<string, string | number>;
    /** The hash the issuing device saw. */
    expected: string | null;
    /** The hash of the row as it is NOW. */
    actual: string | null;
    /** The row as it is NOW — the raw stored values, or `null` when the row is gone. */
    row: Record<string, unknown> | null;
}

/** The answer a conflicted command gets. */
export interface PreconditionConflictAnswer {
    conflict: PreconditionConflict[];
}

/**
 * Check the preconditions of a command against the db.
 *
 * Returns the conflicts — empty when every precondition holds. A precondition on a table without
 * a row hash is an ERROR, not a conflict: the command asked for something the primary cannot
 * judge, and silently letting it through would be the one failure this mechanism must not have.
 */
export function checkPreconditions(
    db: LedgerDatabase,
    preconditions: readonly CommandPrecondition[] | undefined,
): PreconditionConflict[] {
    if (!preconditions?.length) return [];
    const conflicts: PreconditionConflict[] = [];
    for (const precondition of preconditions) {
        const state = rowState(db, precondition.table, precondition.key);
        if (state.hash !== precondition.hash) {
            conflicts.push({
                table: precondition.table,
                key: precondition.key,
                expected: precondition.hash,
                actual: state.hash,
                row: state.row,
            });
        }
    }
    return conflicts;
}

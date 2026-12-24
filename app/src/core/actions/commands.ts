/**
 * Reading the command journal (ADR 0006 point 5): the trail of what the app processed.
 *
 * The journal is a table in the ledger, so reading it opens the ledger — but only when it exists:
 * a fresh install has no ledger yet, and a report must not create one.
 */

import {
    getCommandById,
    ledgerDbExists,
    ledgerDbPath,
    listCommands,
    maxCommandSeq,
    openLedger,
    type CommandJournalEntry,
} from '@steuererklaerung/store';

export interface CommandJournalOptions {
    /** Where the ledger lives. Defaults to the app's ledger. */
    dbPath?: string;
    /** How many rows `list` reads at most. */
    limit?: number;
}

/** One row of the listing: what ran, when and from where — never the input or the answer. */
export type CommandSummary = Pick<
    CommandJournalEntry,
    'seq' | 'id' | 'createdAt' | 'appliedAt' | 'origin' | 'action' | 'status'
>;

/**
 * The last rows of the journal, oldest first. Empty when there is no ledger yet.
 *
 * The input stays out: it carries tax numbers, amounts and document references, and a report one
 * skims must not dump them. {@link commandById} shows one command with everything.
 */
export function commandJournal(options: CommandJournalOptions = {}): CommandSummary[] {
    const path = options.dbPath ?? ledgerDbPath();
    if (path !== ':memory:' && !ledgerDbExists()) return [];
    const db = openLedger(path);
    try {
        const limit = options.limit ?? 100;
        const rows = listCommands(db, { afterSeq: maxCommandSeq(db) - limit, limit });
        return rows.map(({ seq, id, createdAt, appliedAt, origin, action, status }) => ({
            seq,
            id,
            createdAt,
            appliedAt,
            origin,
            action,
            status,
        }));
    } finally {
        db.close();
    }
}

/** One command by its id, or `null` when the journal has never seen it. */
export function commandById(id: string, options: CommandJournalOptions = {}): CommandJournalEntry | null {
    const path = options.dbPath ?? ledgerDbPath();
    if (path !== ':memory:' && !ledgerDbExists()) return null;
    const db = openLedger(path);
    try {
        return getCommandById(db, id);
    } finally {
        db.close();
    }
}

/** The last journal position — where the next command will land. */
export function commandJournalSeq(options: CommandJournalOptions = {}): number {
    const path = options.dbPath ?? ledgerDbPath();
    if (path !== ':memory:' && !ledgerDbExists()) return 0;
    const db = openLedger(path);
    try {
        return maxCommandSeq(db);
    } finally {
        db.close();
    }
}

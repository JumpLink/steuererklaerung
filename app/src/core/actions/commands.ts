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

/** The journal's rows, oldest first. Empty when there is no ledger yet. */
export function commandJournal(options: CommandJournalOptions = {}): CommandJournalEntry[] {
    const path = options.dbPath ?? ledgerDbPath();
    if (path !== ':memory:' && !ledgerDbExists()) return [];
    const db = openLedger(path);
    try {
        return listCommands(db, { limit: options.limit ?? 100 });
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

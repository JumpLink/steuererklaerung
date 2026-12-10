/**
 * Running a command (ADR 0006 points 4–8): validate, run, journal.
 *
 * The order is fixed:
 *
 *   1. **Idempotency.** A command id that is already in the journal returns the STORED answer and
 *      runs nothing. A secondary that resends its outbox after a lost acknowledgement must not
 *      book the same edit twice (point 6).
 *   2. **Validation.** The action's zod schema decides whether the input fits. An input that does
 *      not fit is REJECTED — journalled as such, and the action never runs (point 8).
 *   3. **The action runs.** Its result is the answer.
 *   4. **The journal.** Every command leaves a row — accepted with the answer, or rejected with
 *      the reason (points 5, 8).
 *
 * KNOWN GAP (ADR 0006 point 5 wants the journal row in the SAME transaction as the change): the
 * actions open the ledger per call and commit on their own, so the journal row is written after
 * the action returned. A crash in between leaves a change without a journal row. Step 1b fixes
 * that by handing the actions a db handle, so change and journal commit together.
 */

import {
    appendCommand,
    getCommandById,
    openLedger,
    migrate,
    ledgerDbPath,
    type LedgerDatabase,
} from '@steuererklaerung/store';

import type { CommandEnvelope, CommandOrigin } from './envelope.ts';
import { deviceId } from './device.ts';
import { getAction, type ActionDefinition, type CommandContext } from './registry.ts';

export interface CommandDeps {
    /** Where the ledger lives. Defaults to the app's ledger. */
    dbPath?: string;
    /** This device's id. Defaults to the id in the app's data directory. */
    device?: string;
    /** Where the command came from — overrides the envelope's own origin. */
    origin?: CommandOrigin;
    /** The clock. Defaults to the system clock. */
    now?: () => Date;
    /** The journal's writer — for tests that want a ledger of their own. */
    journal?: {
        append: typeof appendCommand;
        getById: typeof getCommandById;
    };
    /** What the transport knows and the action cannot see in its input. */
    context?: CommandContext;
    /**
     * The action to run, when the caller holds its own instance. The MCP server does: in HTTP mode
     * every session builds its own server, and the registry keeps only the first session's handler.
     * Defaults to the registry entry for `envelope.action`.
     */
    action?: ActionDefinition;
}
/** What running a command produced. */
export interface CommandResult {
    /** The answer — the action's result, or the reason it was rejected. */
    answer: unknown;
    /** The journal row the command left. */
    entry: {
        seq: number;
        id: string;
        status: 'accepted' | 'rejected';
    };
    /** True when the command was already in the journal and nothing ran. */
    replayed: boolean;
}

const defaultJournal = {
    append: appendCommand,
    getById: getCommandById,
};

/** Open the ledger, migrate it, hand it to `fn`, close it. */
function withLedger<T>(dbPath: string, fn: (db: LedgerDatabase) => T): T {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return fn(db);
    } finally {
        db.close();
    }
}

function messageOf(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

/**
 * Run one command.
 *
 * The caller gets the answer; the journal gets the row. A command that was rejected is reported
 * like any other — the answer says why — so the caller does not have to know the difference
 * between "the action said no" and "the action never ran".
 */
export async function executeCommand(envelope: CommandEnvelope, deps: CommandDeps = {}): Promise<CommandResult> {
    const now = deps.now ?? (() => new Date());
    const journal = deps.journal ?? defaultJournal;
    const dbPath = deps.dbPath ?? ledgerDbPath();
    const device = deps.device ?? envelope.device ?? deviceId();
    const origin = deps.origin ?? envelope.origin;

    // 1. Idempotency: a command id already in the journal is answered from the journal.
    const known = withLedger(dbPath, (db) => journal.getById(db, envelope.id));
    if (known) {
        return {
            answer: known.answer,
            entry: { seq: known.seq, id: known.id, status: known.status },
            replayed: true,
        };
    }

    const action = deps.action ?? getAction(envelope.action);
    if (!action) {
        const reason = `There is no action named ${envelope.action}.`;
        const entry = journalEntry(envelope, device, origin, 'rejected', reason, now());
        withLedger(dbPath, (db) => journal.append(db, entry, now().toISOString()));
        return { answer: reason, entry: { seq: 0, id: envelope.id, status: 'rejected' }, replayed: false };
    }

    // 2. Validation: an input that does not fit the action's schema is rejected, and the action
    //    never runs.
    const parsed = action.input.safeParse(envelope.input);
    if (!parsed.success) {
        const reason = `The input does not fit the schema of ${action.name}: ${parsed.error.message}`;
        const entry = journalEntry(envelope, device, origin, 'rejected', reason, now());
        const stored = withLedger(dbPath, (db) => journal.append(db, entry, now().toISOString()));
        return {
            answer: reason,
            entry: { seq: stored.seq, id: stored.id, status: stored.status },
            replayed: false,
        };
    }

    // 3. The action runs.
    let answer: unknown;
    try {
        answer = await action.run(parsed.data, deps.context);
    } catch (err) {
        // A throwing action is journalled as rejected, with the reason. The error itself goes
        //    to the caller unchanged — the caller knows the call failed.
        const reason = messageOf(err);
        try {
            const entry = journalEntry(envelope, device, origin, 'rejected', reason, now());
            withLedger(dbPath, (db) => journal.append(db, entry, now().toISOString()));
        } catch (journalErr) {
            console.error(`[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`);
        }
        throw err;
    }

    // 4. The journal. A failure the action reported in its result is rejected like a thrown one.
    //    A journal that cannot be written AFTER the change happened must not turn the call into a
    //    failure: the caller would retry and book the change twice. The gap is the one step 1b closes.
    const status = action.rejection?.(answer) ? 'rejected' : 'accepted';
    try {
        const entry = journalEntry(envelope, device, origin, status, answer, now());
        const stored = withLedger(dbPath, (db) => journal.append(db, entry, now().toISOString()));
        return { answer, entry: { seq: stored.seq, id: stored.id, status: stored.status }, replayed: false };
    } catch (journalErr) {
        console.error(`[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`);
        return { answer, entry: { seq: 0, id: envelope.id, status }, replayed: false };
    }
}

function journalEntry(
    envelope: CommandEnvelope,
    device: string,
    origin: CommandOrigin,
    status: 'accepted' | 'rejected',
    answer: unknown,
    now: Date,
) {
    return {
        id: envelope.id,
        device,
        epoch: envelope.epoch,
        baseSeq: envelope.baseSeq ?? null,
        action: envelope.action,
        schema: envelope.schema,
        input: envelope.input ?? {},
        origin,
        status,
        answer,
        createdAt: envelope.createdAt ?? now.toISOString(),
    };
}

/**
 * The epoch every command is issued under.
 *
 * The epoch guards against two primaries (ADR 0006 point 13): it increases when a device is
 * promoted. There is no promotion yet, so every instance is the primary of its own vault and the
 * epoch is 0. The constant lives here so the promotion work has one place to change.
 */
export const CURRENT_EPOCH = 0;

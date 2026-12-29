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
 *   3. **Preconditions.** The rows the command expects to find unchanged are compared with the
 *      rows as they are now. A row that changed is a CONFLICT — journalled as such, and the
 *      action never runs (point 7).
 *   4. **The action runs.** Its result is the answer.
 *   5. **The journal.** Every command leaves a row — accepted with the answer, rejected with the
 *      reason, or conflict with the rows that changed (points 5, 8).
 *
 * ## Serialisation
 *
 * Commands run ONE AT A TIME. A promise chain (not a mutex primitive) keeps them apart: the next
 * command starts only after the previous one has settled. Two reasons:
 *
 *   - The ledger's ambient scope (see {@link withLedgerScope}) is a module-level variable, not an
 *     AsyncLocalStorage: gjsify's does not propagate across an `await` (gjsify/gjsify#2818), so an
 *     async action would lose the db halfway through. With commands serialised, no second command
 *     can observe the scope while it is set.
 *   - The ledger is one SQLite file. Two commands writing it at the same time would fight over the
 *     write lock, and the loser's result would depend on who won.
 *
 * A command that FAILS does not jam the chain: the chain continues with the next command. The
 * failure travels to the caller as the rejected promise, not as a stuck queue.
 *
 * ## Where the journal row is written (ADR 0006 point 5)
 *
 * A `local` action and its journal row commit in ONE transaction: one db, one BEGIN, the action's
 * writes and the journal row inside it, one COMMIT. A crash in between can no longer leave a
 * change without a trail.
 *
 *   - The action THROWS: the transaction is rolled back — the change is discarded — and the
 *     `rejected` row is journalled in its own transaction. The trail says "this was tried and
 *     failed", and the change did not happen.
 *   - The action REPORTS a failure in its answer (an MCP tool's `isError`): the change stays, so
 *     the transaction commits, and the row is journalled as `rejected` inside that same
 *     transaction. Today's semantics: the work was done, the answer says it failed.
 *   - A PRECONDITION conflicts: the transaction is rolled back — the action never ran — and the
 *     `conflict` row is journalled in its own transaction, like the throw path. The trail says
 *     "this was tried and did not apply, because the row had changed".
 *
 * An `external` action keeps the old order: the action runs first (it may hold a network call),
 * the journal row follows. A write transaction must not be held open across a network wait — it
 * would block every other writer on the ledger for the length of the call. ADR 0006 § 14 fixes
 * this properly, with two phases (prepare, then commit).
 */

import {
    appendCommand,
    getCommandById,
    openLedger,
    migrate,
    ledgerDbPath,
    withLedgerScope,
    withStoreWritesAsync,
    type CommandStatus,
    type LedgerDatabase,
} from '@steuererklaerung/store';

import type { CommandEnvelope, CommandOrigin } from './envelope.ts';
import { deviceId } from './device.ts';
import { checkPreconditions, type PreconditionConflict, type PreconditionConflictAnswer } from './preconditions.ts';
import { getAction, type ActionDefinition, type CommandContext } from './registry.ts';
import { SECRET_FIELD } from './secret-fields.ts';
import { askMainDevice, runOnCopy } from '../vault/send.ts';
import { mayChangeBooks, readVaultState, VaultError } from '../vault/state.ts';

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
    /** Keep the write on this device when the main device is away and the action allows it. */
    mayWait?: boolean;
}
/** What running a command produced. */
export interface CommandResult {
    /** The answer — the action's result, or the reason it was rejected. */
    answer: unknown;
    /** The journal row the command left. */
    entry: {
        seq: number;
        id: string;
        status: CommandStatus;
    };
    /** True when the command was already in the journal and nothing ran. */
    replayed: boolean;
    /** True when the main device ran it, so the answer is the action's own and not the caller's `run`. */
    elsewhere?: true;
    /** True when the change is kept on this device and goes to the main device later. There is no answer yet. */
    waiting?: true;
}

const defaultJournal = {
    append: appendCommand,
    getById: getCommandById,
};

/** On a copy of the books the journal is the main device's; what a device does for itself is not in it. */
const noJournal: NonNullable<CommandDeps['journal']> = {
    append: (_db, input, appliedAt) => ({
        ...input,
        seq: 0,
        baseSeq: input.baseSeq ?? null,
        input: input.input ?? {},
        answer: input.answer ?? null,
        appliedAt,
    }),
    getById: () => null,
};

/**
 * Open the ledger, migrate it, hand it to `fn`, close it.
 *
 * Used for the parts of a command that run OUTSIDE the action's transaction: the idempotency
 * check, and the journal row of a rejected command. The action's own writes never go through here
 * — they share the transaction with the journal row.
 */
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
 * The command chain: one command at a time.
 *
 * A promise chain rather than a lock: `chain` is the promise the LAST command settled with, and
 * the next command's work only starts after it. A command that FAILS settles the chain with the
 * failure — but the chain catches it first, so the next command still runs. A stuck chain would
 * block every later command for good; a failed one only fails its own command.
 */
let chain: Promise<unknown> = Promise.resolve();

/**
 * Run `fn` after every command queued before it has finished.
 *
 * The result — value or failure — belongs to `fn` alone; the chain itself never rejects, so a
 * failed command cannot jam the ones behind it.
 */
function serialise<T>(fn: () => Promise<T>): Promise<T> {
    const result = chain.then(fn, fn);
    // The chain continues with a settled promise whatever `fn` did.
    chain = result.then(
        () => undefined,
        () => undefined,
    );
    return result;
}

/**
 * Run one command.
 *
 * The caller gets the answer; the journal gets the row. A command that was rejected is reported
 * like any other — the answer says why — so the caller does not have to know the difference
 * between "the action said no" and "the action never ran".
 */
export async function executeCommand(envelope: CommandEnvelope, deps: CommandDeps = {}): Promise<CommandResult> {
    const action = deps.action ?? getAction(envelope.action);
    if (!action || action.effects === 'read' || mayChangeBooks()) {
        if (action?.waitsForPerson) return runCommand(envelope, deps);
        return serialise(() => runCommand(envelope, deps));
    }
    if (action.onCopy === 'here') return serialise(() => runCommand(envelope, { ...deps, journal: noJournal }));
    const { supersededBy } = readVaultState();
    if (action.onCopy && !supersededBy) {
        return runOnCopy(envelope, action, (here) => runWithoutJournal(here, { ...deps, action }), {
            dbPath: deps.dbPath,
            mayWait: deps.mayWait,
        });
    }
    const why = supersededBy
        ? 'Another device took over as the main device, so this one no longer changes the books.'
        : 'This device holds a copy of the books.';
    throw new VaultError('not-main', `${why} Do this on the main device: ${action.name}.`);
}

/**
 * Show a change on a copy while the main device has not confirmed it. The next received state
 * replaces it, and the journal row comes from the main device.
 */
export function runWithoutJournal(envelope: CommandEnvelope, deps: CommandDeps): Promise<CommandResult> {
    return serialise(() => withStoreWritesAsync(() => runCommand(envelope, { ...deps, journal: noJournal })));
}

/**
 * Run a read whose input was validated: here, or on the main device when only that one can answer it
 * (`onCopy: 'live'`, for example a form that needs ERiC on a device without it).
 */
export async function runRead(
    action: ActionDefinition,
    input: Record<string, unknown>,
    context: CommandContext = {},
): Promise<unknown> {
    const asks = action.onCopy === 'live' && readVaultState().role !== 'main';
    if (!asks || (await action.answersHere?.(input))) return action.run(input, context);
    return askMainDevice(action, input, context.origin ?? 'mcp');
}

/** The command's own work — runs inside the chain, one command at a time. */
async function runCommand(envelope: CommandEnvelope, deps: CommandDeps): Promise<CommandResult> {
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

    // A READ is not a command. It changes nothing, so it gets no journal row and no
    // serialization: the input is validated and the action runs, and that is all. `runAction`
    // short-circuits before it gets here — this guard is the belt to that pair of braces, so a
    // read can never be journalled even if it is run through the command layer by mistake.
    if (action.effects === 'read') {
        const readParsed = action.input.safeParse(envelope.input);
        if (!readParsed.success) {
            const reason = `The input does not fit the schema of ${action.name}: ${readParsed.error.message}`;
            return { answer: reason, entry: { seq: 0, id: envelope.id, status: 'rejected' }, replayed: false };
        }
        const input = readParsed.data as Record<string, unknown>;
        const readAnswer = await runRead(action, input, { ...deps.context, origin });
        return { answer: readAnswer, entry: { seq: 0, id: envelope.id, status: 'accepted' }, replayed: false };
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

    // 3 + 4. The action runs, and the journal row lands with it.
    if (action.effects === 'local')
        return runLocal(envelope, action, parsed.data, deps, journal, dbPath, device, origin, now);
    return runExternal(envelope, action, parsed.data, deps, journal, dbPath, device, origin, now);
}

/**
 * A `local` action: the writes and the journal row commit in ONE transaction.
 *
 * The action runs inside the transaction and inside the ledger's ambient scope, so every helper it
 * calls writes to THIS db — no second db, no second transaction. The journal row is appended to the
 * same db before the COMMIT.
 */
async function runLocal(
    envelope: CommandEnvelope,
    action: ActionDefinition,
    input: unknown,
    deps: CommandDeps,
    journal: { append: typeof appendCommand; getById: typeof getCommandById },
    dbPath: string,
    device: string,
    origin: CommandOrigin,
    now: () => Date,
): Promise<CommandResult> {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        db.exec('BEGIN');
        // The preconditions are checked INSIDE the transaction, right after BEGIN, on the same db:
        // the check and the write then see the same snapshot, and no other writer can slip in
        // between them. A conflict rolls the transaction back — the action never runs.
        let conflicts: PreconditionConflict[];
        try {
            conflicts = checkPreconditions(db, envelope.preconditions);
        } catch (err) {
            // A precondition on a table without a row hash cannot be judged. The command is
            // rejected, the action never runs, and the trail says why.
            rollback(db);
            const reason = messageOf(err);
            try {
                const entry = journalEntry(envelope, device, origin, 'rejected', reason, now());
                withLedger(dbPath, (rowDb) => journal.append(rowDb, entry, now().toISOString()));
            } catch (journalErr) {
                console.error(
                    `[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`,
                );
            }
            return {
                answer: reason,
                entry: { seq: 0, id: envelope.id, status: 'rejected' },
                replayed: false,
            };
        }
        if (conflicts.length) {
            rollback(db);
            const answer: PreconditionConflictAnswer = { conflict: conflicts };
            const entry = journalEntry(envelope, device, origin, 'conflict', answer, now());
            let stored = { seq: 0, id: envelope.id, status: 'conflict' as CommandStatus };
            try {
                stored = withLedger(dbPath, (rowDb) => journal.append(rowDb, entry, now().toISOString()));
            } catch (journalErr) {
                console.error(
                    `[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`,
                );
            }
            return { answer, entry: stored, replayed: false };
        }
        let answer: unknown;
        try {
            answer = await withLedgerScope(db, () => action.run(input, { ...deps.context, origin }));
        } catch (err) {
            // The action threw: its writes are discarded. The failure travels to the caller
            // unchanged — the caller knows the call failed. The trail says "tried and failed",
            // so the `rejected` row goes into its own transaction.
            rollback(db);
            const reason = messageOf(err);
            try {
                const entry = journalEntry(envelope, device, origin, 'rejected', reason, now());
                withLedger(dbPath, (rowDb) => journal.append(rowDb, entry, now().toISOString()));
            } catch (journalErr) {
                console.error(
                    `[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`,
                );
            }
            throw err;
        }

        // The action ran. A failure it REPORTED (not threw) keeps its writes: the work was done,
        // the answer says it failed. The row is journalled as rejected — in the same transaction.
        const status = action.rejection?.(answer) ? 'rejected' : 'accepted';
        const entry = journalEntry(envelope, device, origin, status, action.journalAnswer?.(answer) ?? answer, now());
        const stored = journal.append(db, entry, now().toISOString());
        db.exec('COMMIT');
        return { answer, entry: { seq: stored.seq, id: stored.id, status: stored.status }, replayed: false };
    } finally {
        db.close();
    }
}

/** Roll back an open transaction, tolerating a db that has none left. */
function rollback(db: LedgerDatabase): void {
    try {
        db.exec('ROLLBACK');
    } catch {
        // Nothing to roll back — the transaction was already gone.
    }
}

/**
 * An `external` action: the action runs first, the journal row follows.
 *
 * The action may hold a network call or spawn a process. A write transaction must not stay open
 * across such a wait — it would block every other writer on the ledger for the length of the call.
 * So the order is the old one: the change, then the row.
 *
 * A journal that cannot be written AFTER the change happened must not turn the call into a
 * failure: the caller would retry and book the change twice. ADR 0006 § 14 replaces this order
 * with two phases (prepare, then commit).
 */
async function runExternal(
    envelope: CommandEnvelope,
    action: ActionDefinition,
    input: unknown,
    deps: CommandDeps,
    journal: { append: typeof appendCommand; getById: typeof getCommandById },
    dbPath: string,
    device: string,
    origin: CommandOrigin,
    now: () => Date,
): Promise<CommandResult> {
    // The preconditions are checked in a SHORT READ, before the action runs. The action may hold
    // a network call, and the ledger's write lock must not be held across such a wait — so the
    // check and the write are two moments, and a row can change between them. ADR 0006 § 14
    // closes that window with two phases (prepare, then commit).
    let conflicts: PreconditionConflict[];
    try {
        conflicts = withLedger(dbPath, (db) => checkPreconditions(db, envelope.preconditions));
    } catch (err) {
        // A precondition on a table without a row hash cannot be judged. The command is rejected,
        // the action never runs, and the trail says why.
        const reason = messageOf(err);
        try {
            const entry = journalEntry(envelope, device, origin, 'rejected', reason, now());
            withLedger(dbPath, (db) => journal.append(db, entry, now().toISOString()));
        } catch (journalErr) {
            console.error(`[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`);
        }
        return {
            answer: reason,
            entry: { seq: 0, id: envelope.id, status: 'rejected' },
            replayed: false,
        };
    }
    if (conflicts.length) {
        const answer: PreconditionConflictAnswer = { conflict: conflicts };
        const entry = journalEntry(envelope, device, origin, 'conflict', answer, now());
        try {
            const stored = withLedger(dbPath, (db) => journal.append(db, entry, now().toISOString()));
            return { answer, entry: { seq: stored.seq, id: stored.id, status: stored.status }, replayed: false };
        } catch (journalErr) {
            console.error(`[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`);
            return { answer, entry: { seq: 0, id: envelope.id, status: 'conflict' }, replayed: false };
        }
    }

    let answer: unknown;
    try {
        answer = await action.run(input, { ...deps.context, origin });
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

    const status = action.rejection?.(answer) ? 'rejected' : 'accepted';
    // The action may have made this device a copy (`join_device`): the journal here is the main device's now.
    const trail = action.onCopy === 'here' && !mayChangeBooks() ? noJournal : journal;
    try {
        const entry = journalEntry(envelope, device, origin, status, action.journalAnswer?.(answer) ?? answer, now());
        const stored = withLedger(dbPath, (db) => trail.append(db, entry, now().toISOString()));
        return { answer, entry: { seq: stored.seq, id: stored.id, status: stored.status }, replayed: false };
    } catch (journalErr) {
        console.error(`[commands] the journal row for ${envelope.id} was not written: ${messageOf(journalErr)}`);
        return { answer, entry: { seq: 0, id: envelope.id, status }, replayed: false };
    }
}

/** What the journal stores instead of a secret. */
export const REDACTED = '[redacted]';

/**
 * The input as the journal stores it: every secret field replaced by {@link REDACTED}.
 *
 * The journal lives in `ledger.db`, goes into every backup and will be replicated to secondaries
 * (ADR 0006). A keystore PIN, a FinTS PIN or an API token passed to an action must reach the action,
 * never the journal. The match is by field NAME, so a new action with a `pin` or `…Token` field is
 * covered without being listed anywhere. Over-matching only costs a replay its value — a secret
 * is never replayed from the journal anyway, the person enters it again.
 */
export function redactSecrets(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(redactSecrets);
    if (value === null || typeof value !== 'object') return value;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
        out[key] = SECRET_FIELD.test(key) && field != null && field !== '' ? REDACTED : redactSecrets(field);
    }
    return out;
}

function journalEntry(
    envelope: CommandEnvelope,
    device: string,
    origin: CommandOrigin,
    status: CommandStatus,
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
        input: redactSecrets(envelope.input ?? {}),
        origin,
        status,
        answer,
        createdAt: envelope.createdAt ?? now.toISOString(),
    };
}

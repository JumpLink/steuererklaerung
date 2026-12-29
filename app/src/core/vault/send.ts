/**
 * A write on a device that holds a copy: hand it to the main device, or note it and show it at once
 * (ADR 0006, step 3b). Runs in the process that made the change; the node picks the entry up.
 */

import { randomUUID } from 'node:crypto';

import { ledgerDbPath, openLedger, rowState } from '@steuererklaerung/store';

import { uuidv7, type CommandEnvelope, type CommandOrigin, type CommandPrecondition } from '../commands/envelope.ts';
import type { CommandResult } from '../commands/execute.ts';
import type { ActionDefinition } from '../commands/registry.ts';
import { getManifestPath } from '../config/manifest.ts';
import { devicesDir } from '../devices/files.ts';
import { onlyAsks, OPEN, Outbox, SERVER_ALONE, withVaultLock, type OutboxEntry } from './outbox.ts';
import { readSyncProgress } from './progress.ts';
import { carriesSecret, missingSecret, pathField, seal, withoutSecrets } from './sealed.ts';
import { currentEpoch, readVaultState, VaultError, vaultStatePath, type VaultState } from './state.ts';

/** How long the main device may take. It may fetch from a bank or a document server. */
const ANSWER_MS = 10 * 60_000;
/** How long to wait for the state that shows an accepted change; the change itself is done. */
const SHOWN_MS = 15_000;
const LOOK_MS = 100;

type Input = Record<string, unknown>;

function valueAt(input: Input, path: string): unknown {
    return path.split('.').reduce<unknown>((value, key) => (value as Input | undefined)?.[key], input);
}

function withValueAt(input: Input, path: string, value: unknown): Input {
    const [key, ...rest] = path.split('.');
    return {
        ...input,
        [key]: rest.length ? withValueAt((input[key] ?? {}) as Input, rest.join('.'), value) : value,
    };
}

/**
 * Make an input that gives the same rows on both devices. `newId` is the id the row already has,
 * when the action ran before.
 */
export function prepareOffline(action: ActionDefinition, input: Input, now: Date, newId?: string): Input {
    const { newId: rule, stamp } = action.offline ?? {};
    const stamped = (stamp ? stamp(input, now) : input) as Input;
    if (!rule || valueAt(stamped, rule.path) || (rule.path !== 'id' && stamped.id)) return stamped;
    return withValueAt(stamped, rule.path, newId ?? `${rule.prefix}${randomUUID()}`);
}

/** The key of the row the action checks, when the input names one. */
export function rowOf(action: ActionDefinition, input: Input): { table: string; key: string } | null {
    const rule = action.offline?.row ?? action.precondition;
    if (!rule || rule.key.length !== 1) return null;
    const key = valueAt(input, rule.key[0].input);
    return typeof key === 'string' ? { table: rule.table, key } : null;
}

/** The rows a change creates or changes, by id: what a later change may build on. */
export function touchedIds(action: ActionDefinition, input: Input): string[] {
    const created = action.offline?.newId && valueAt(input, action.offline.newId.path);
    return [...new Set([created, rowOf(action, input)?.key].filter((id): id is string => typeof id === 'string'))];
}

/** Every text the input holds, at any depth. */
function textsOf(value: unknown): string[] {
    if (typeof value === 'string') return [value];
    if (typeof value !== 'object' || value === null) return [];
    return Object.values(value).flatMap(textsOf);
}

/** The open changes that touched a row this input names. */
export function buildsOn(entries: readonly OutboxEntry[], input: Input): string[] {
    const named = new Set(textsOf(input));
    return entries.filter((e) => e.touches.some((id) => named.has(id))).map((e) => e.envelope.id);
}

/** The manifest of this device means nothing on another one; any other path cannot travel at all. */
function withoutManifestPath(input: Input): Input {
    if (input.path === undefined) return input;
    if (input.path !== getManifestPath()) {
        throw foreignPath();
    }
    const { path: _path, ...rest } = input;
    return rest;
}

const foreignPath = (): VaultError =>
    new VaultError('not-main', 'A path on this device means nothing on the main device. Do this there.');

/** Where the copy lives. Tests give a directory of their own. */
export interface CopyPlace {
    dir?: string;
    dbPath?: string;
    /** Keep the change for later when the main device is away and the action allows it. */
    mayWait?: boolean;
}

function receivedState(dir: string): VaultState & { vaultId: string } {
    const state = readVaultState(vaultStatePath(dir));
    if (state.vaultId === null) {
        throw new VaultError('nothing-received', 'This device joined another one and has not received the books yet.');
    }
    return { ...state, vaultId: state.vaultId };
}

/** Let the main device answer a read. It uses its own ERiC, certificate and PIN. */
export async function askMainDevice(
    action: Pick<ActionDefinition, 'name' | 'schemaVersion'>,
    input: Input,
    origin: CommandOrigin,
    { dir = devicesDir(), waitMs }: CopyPlace & { waitMs?: number } = {},
): Promise<unknown> {
    const { vaultId } = receivedState(dir);
    if (carriesSecret(input)) throw new VaultError('not-main', 'A secret given here is not sent to the main device.');
    if (pathField(input)) throw foreignPath();
    const question = { action: action.name, schema: action.schemaVersion, input, origin };
    return ask('question', question, vaultId, dir, waitMs);
}

async function ask(
    kind: 'question' | 'key',
    asked: Pick<CommandEnvelope, 'action' | 'schema' | 'input' | 'origin'> & { id?: string },
    vaultId: string,
    dir: string,
    waitMs?: number,
): Promise<unknown> {
    const envelope = { id: uuidv7(), device: '', epoch: currentEpoch(), createdAt: new Date().toISOString(), ...asked };
    const { answer } = await sendLive({ ...unsent(envelope, vaultId), kind }, dir, { waitMs });
    return answer;
}

/**
 * Send a command with a secret the person typed for it. The main device makes a key for it first, and
 * only the encrypted input leaves this process.
 */
async function sendSealed(
    envelope: CommandEnvelope,
    action: ActionDefinition,
    runHere: (envelope: CommandEnvelope) => Promise<CommandResult>,
    { vaultId, mainId }: VaultState & { vaultId: string },
    dir: string,
): Promise<CommandResult> {
    if (!mayBeSealed(envelope.origin)) {
        throw new VaultError('not-main', `Only the person can do this, in the app or in a terminal: ${action.name}.`);
    }
    const parsed = action.input.safeParse(envelope.input);
    if (!parsed.success) return runHere(envelope);
    const input = parsed.data as Input;
    if (pathField(input)) throw foreignPath();
    if (missingSecret(action, input)) {
        throw new VaultError(
            'needs-secret',
            'On this device the PIN has to be entered each time. A stored one is not used.',
        );
    }
    const { origin } = envelope;
    const id = uuidv7();
    const offered = await ask(
        'key',
        { id, action: action.name, schema: action.schemaVersion, input: {}, origin },
        vaultId,
        dir,
    );
    const sealed = await seal({ ...envelope, input }, offered, { id, vaultId, mainId });
    return sendLive({ ...unsent({ ...envelope, input: withoutSecrets(input) }, vaultId), sealed }, dir);
}

/** A secret travels only for the person: in the app, or typed in a terminal. */
export function mayBeSealed(origin: CommandOrigin): boolean {
    return origin === 'desktop' || origin === 'cli';
}

/** Send a change to the main device, or queue it. `runHere` runs it on the copy, without a journal row. */
export async function runOnCopy(
    envelope: CommandEnvelope,
    action: ActionDefinition,
    runHere: (envelope: CommandEnvelope) => Promise<CommandResult>,
    { dir = devicesDir(), dbPath = ledgerDbPath(), mayWait = false }: CopyPlace = {},
): Promise<CommandResult> {
    const state = receivedState(dir);
    if (needsPersonThere(action, envelope.origin)) {
        throw new VaultError('not-main', `The assistant can only do this on the main device: ${action.name}.`);
    }
    if (action.onCopy === 'sealed') return sendSealed(envelope, action, runHere, state, dir);
    const parsed = action.input.safeParse(envelope.input);
    // The same answer as on the main device, without the way there.
    if (!parsed.success) return runHere(envelope);
    const input = withoutManifestPath(action.ownInput?.(parsed.data) ?? parsed.data);
    const entry = unsent({ ...envelope, input }, state.vaultId);
    const offline = action.onCopy === 'offline' && action.offline?.applies?.(input) !== false;
    // A server hands its copy on, so it shows only what the main device confirmed.
    if (!offline || state.role === 'server') {
        const waits = mayWait && action.mayWait === true && state.role !== 'server';
        return sendLive(entry, dir, { waits });
    }
    return queue(entry, action, runHere, dir, dbPath);
}

/** What waits for the person's approval may not be approved on one device and run on another. */
export function needsPersonThere(action: ActionDefinition, origin: CommandOrigin): boolean {
    return (origin === 'mcp' || origin === 'assistant') && !!(action.approval || action.selfQueueing);
}

type NewEntry = Omit<OutboxEntry, 'changedAt'>;

const unsent = (envelope: CommandEnvelope, vaultId: string): NewEntry => ({
    envelope,
    vaultId,
    from: null,
    kind: 'live',
    touches: [],
    dependsOn: [],
    state: 'queued',
    answer: null,
});

async function queue(
    entry: NewEntry,
    action: ActionDefinition,
    runHere: (envelope: CommandEnvelope) => Promise<CommandResult>,
    dir: string,
    dbPath: string,
): Promise<CommandResult> {
    const outbox = new Outbox(dir);
    return withVaultLock(dir, async () => {
        const input = prepareOffline(action, entry.envelope.input as Input, new Date());
        const here = { ...entry.envelope, input };
        const open = outbox.list().filter((e) => e.from === null && OPEN.includes(e.state));
        const row = rowOf(action, input);
        // The main device compares with what this device received. A row an open change already touched
        // looks different here; that change is compared itself, and this one depends on it.
        const changedHere = row !== null && open.some((e) => e.touches.includes(row.key));
        const preconditions = changedHere ? [] : (here.preconditions ?? receivedRow(row, dbPath));
        outbox.put({
            ...entry,
            envelope: { ...here, preconditions },
            kind: 'offline',
            touches: touchedIds(action, input),
            dependsOn: buildsOn(open, input),
        });
        let kept = false;
        try {
            const result = await runHere(here);
            kept = result.entry.status === 'accepted';
            return result;
        } finally {
            // What does not work here is not sent: the person sees the reason now.
            if (!kept) outbox.remove(here.id);
        }
    });
}

function receivedRow(row: { table: string; key: string } | null, dbPath: string): CommandPrecondition[] {
    if (!row) return [];
    const db = openLedger(dbPath);
    try {
        return [{ ...row, hash: rowState(db, row.table, row.key).hash }];
    } finally {
        db.close();
    }
}

/**
 * Hand the change to the node and wait for the answer of the main device. With `waits` a change that does
 * not get there is kept instead of refused.
 */
async function sendLive(
    entry: NewEntry,
    dir: string,
    { waits = false, waitMs = ANSWER_MS }: { waits?: boolean; waitMs?: number } = {},
): Promise<CommandResult> {
    const connected = (): boolean => !!readSyncProgress(dir)?.source;
    const outbox = new Outbox(dir);
    const { id } = entry.envelope;
    const kept: CommandResult = {
        answer: null,
        entry: { seq: 0, id, status: 'accepted' },
        replayed: false,
        waiting: true,
    };
    if (!connected()) {
        if (!waits) throw notConnected();
        outbox.put({ ...entry, ...KEPT });
        return kept;
    }
    const until = Date.now() + waitMs;
    outbox.put(entry);
    let shownUntil = Number.POSITIVE_INFINITY;
    for (;;) {
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
        const now = outbox.get(id);
        const away = !connected() || now?.answer === SERVER_ALONE;
        if (waits && away && (await keep(outbox, id, dir))) return kept;
        if (!now) throw new VaultError('no-answer', 'The change was discarded.');
        // An answer changes nothing here, so no state follows it.
        if (now.state === 'accepted' && onlyAsks(now)) shownUntil = 0;
        else if (now.state === 'accepted') shownUntil = Math.min(shownUntil, Date.now() + SHOWN_MS);
        if (now.state === 'settled' || Date.now() > shownUntil) {
            // Not settled yet: the entry stays until its state arrives, and the node removes it.
            if (now.state === 'settled' || onlyAsks(now)) outbox.remove(id);
            return { answer: now.answer, entry: { seq: 0, id, status: 'accepted' }, replayed: false, elsewhere: true };
        }
        if (now.state === 'conflict' || now.state === 'rejected') {
            outbox.remove(id);
            // A refusal is a text, like the message of the error the action would have thrown here. An
            // action that reports its failure answers with an object, and the caller reads that.
            if (now.state === 'rejected' && typeof now.answer === 'string') throw new Error(now.answer);
            return { answer: now.answer, entry: { seq: 0, id, status: now.state }, replayed: false, elsewhere: true };
        }
        if (now.state === 'queued' && !connected() && (await withdraw(outbox, id, dir))) throw notConnected();
        if (Date.now() > until) {
            if (onlyAsks(now)) {
                outbox.remove(id);
                throw new VaultError('no-answer', 'The main device has not answered.');
            }
            throw new VaultError('no-answer', 'The main device has not answered. The change may still arrive there.');
        }
    }
}

/** A server on the way keeps an `offline` change too while the main device is off. */
const KEPT = { kind: 'offline', waits: true } as const;

/** Leave a change to the node, which sends it once there is a connection. False when it was answered already. */
function keep(outbox: Outbox, id: string, dir: string): Promise<boolean> {
    return withVaultLock(dir, async () => {
        const entry = outbox.get(id);
        if (!entry || (entry.answer !== SERVER_ALONE && entry.state !== 'queued' && entry.state !== 'sent'))
            return false;
        outbox.update(id, { ...KEPT, state: 'queued', answer: null });
        return true;
    });
}

/** Take back a change the node has not sent. False when it was faster. */
export function withdraw(outbox: Outbox, id: string, dir: string): Promise<boolean> {
    return withVaultLock(dir, async () => {
        if (outbox.get(id)?.state !== 'queued') return false;
        outbox.remove(id);
        return true;
    });
}

const notConnected = (): VaultError =>
    new VaultError('not-connected', 'This needs the main device, and there is no connection to it.');

/**
 * A write on a device that holds a copy: hand it to the main device, or note it and show it at once
 * (ADR 0006, step 3b). Runs in the process that made the change; the node picks the entry up.
 */

import { randomUUID } from 'node:crypto';

import { ledgerDbPath, openLedger, rowState } from '@steuererklaerung/store';

import type { CommandEnvelope, CommandOrigin, CommandPrecondition } from '../commands/envelope.ts';
import type { CommandResult } from '../commands/execute.ts';
import type { ActionDefinition } from '../commands/registry.ts';
import { getManifestPath } from '../config/manifest.ts';
import { devicesDir } from '../devices/files.ts';
import { OPEN, Outbox, withVaultLock, type OutboxEntry } from './outbox.ts';
import { readSyncProgress } from './progress.ts';
import { readVaultState, VaultError, vaultStatePath } from './state.ts';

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
        throw new VaultError('not-main', 'A path on this device means nothing on the main device. Do this there.');
    }
    const { path: _path, ...rest } = input;
    return rest;
}

/** Where the copy lives. Tests give a directory of their own. */
export interface CopyPlace {
    dir?: string;
    dbPath?: string;
}

/** Send a change to the main device, or queue it. `runHere` runs it on the copy, without a journal row. */
export async function runOnCopy(
    envelope: CommandEnvelope,
    action: ActionDefinition,
    runHere: (envelope: CommandEnvelope) => Promise<CommandResult>,
    { dir = devicesDir(), dbPath = ledgerDbPath() }: CopyPlace = {},
): Promise<CommandResult> {
    const state = readVaultState(vaultStatePath(dir));
    if (state.vaultId === null) {
        throw new VaultError('nothing-received', 'This device joined another one and has not received the books yet.');
    }
    if (needsPersonThere(action, envelope.origin)) {
        throw new VaultError('not-main', `The assistant can only do this on the main device: ${action.name}.`);
    }
    const parsed = action.input.safeParse(envelope.input);
    // The same answer as on the main device, without the way there.
    if (!parsed.success) return runHere(envelope);
    const input = withoutManifestPath(action.ownInput?.(parsed.data) ?? parsed.data);
    const entry: NewEntry = {
        envelope: { ...envelope, input },
        vaultId: state.vaultId,
        from: null,
        kind: 'live',
        touches: [],
        dependsOn: [],
        state: 'queued',
        answer: null,
    };
    const offline = action.onCopy === 'offline' && action.offline?.applies?.(input) !== false;
    // A server hands its copy on, so it shows only what the main device confirmed.
    if (!offline || state.role === 'server') return sendLive(entry, dir);
    return queue(entry, action, runHere, dir, dbPath);
}

/** What waits for the person's approval may not be approved on one device and run on another. */
export function needsPersonThere(action: ActionDefinition, origin: CommandOrigin): boolean {
    return (origin === 'mcp' || origin === 'assistant') && !!(action.approval || action.selfQueueing);
}

type NewEntry = Omit<OutboxEntry, 'changedAt'>;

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

/** Hand the change to the node and wait for the answer of the main device. */
async function sendLive(entry: NewEntry, dir: string): Promise<CommandResult> {
    const connected = (): boolean => !!readSyncProgress(dir)?.source;
    if (!connected()) throw notConnected();
    const outbox = new Outbox(dir);
    const { id } = entry.envelope;
    const until = Date.now() + ANSWER_MS;
    outbox.put(entry);
    let shownUntil = Number.POSITIVE_INFINITY;
    for (;;) {
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
        const now = outbox.get(id);
        if (!now) throw new VaultError('no-answer', 'The change was discarded.');
        if (now.state === 'accepted') shownUntil = Math.min(shownUntil, Date.now() + SHOWN_MS);
        if (now.state === 'settled' || Date.now() > shownUntil) {
            // Not settled yet: the entry stays until its state arrives, and the node removes it.
            if (now.state === 'settled') outbox.remove(id);
            return { answer: now.answer, entry: { seq: 0, id, status: 'accepted' }, replayed: false, elsewhere: true };
        }
        if (now.state === 'conflict' || now.state === 'rejected') {
            outbox.remove(id);
            // A refusal is a text, like the message of the error the action would have thrown here.
            if (now.state === 'rejected') throw new Error(String(now.answer));
            return { answer: now.answer, entry: { seq: 0, id, status: now.state }, replayed: false, elsewhere: true };
        }
        if (now.state === 'queued' && !connected() && (await withdraw(outbox, id, dir))) throw notConnected();
        if (Date.now() > until) {
            throw new VaultError('no-answer', 'The main device has not answered. The change may still arrive there.');
        }
    }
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

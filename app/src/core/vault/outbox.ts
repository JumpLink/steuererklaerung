/**
 * Changes made on a copy that the main device has not confirmed yet (ADR 0006, step 3b).
 *
 * One file per command, outside the ledger, because every received state replaces the ledger. The
 * app, the CLI and the MCP server write here; only the running node talks to the main device. The
 * command id is a UUIDv7, so the names sort in the order the changes were made.
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { appendCommand, getCommandById, openLedger, withStoreWrites } from '@steuererklaerung/store';

import type { CommandEnvelope } from '../commands/envelope.ts';
import { writePrivate } from '../lib/private-file.ts';
import { takeProcessLock } from '../lib/process-lock.ts';
import { VaultError } from './state.ts';

/**
 * `queued`: not sent. `sent`: on its way, or waiting on a server. `accepted`: done on the main
 * device, the state that shows it is not here yet. `settled`: here too. `conflict`, `rejected`: the
 * main device said no. `not-shared`: a former main device made it, and it cannot be repeated on the
 * new one.
 */
export type OutboxState = 'queued' | 'sent' | 'accepted' | 'settled' | 'conflict' | 'rejected' | 'not-shared';

/** States only the person ends. */
export const PROBLEMS: readonly OutboxState[] = ['conflict', 'rejected', 'not-shared'];
/** States in which the change is not in the received books. */
export const OPEN: readonly OutboxState[] = ['queued', 'sent', 'accepted'];

export const OUTBOX_KINDS = ['live', 'offline', 'question', 'key'] as const;
export type OutboxKind = (typeof OUTBOX_KINDS)[number];

/** What a server says to a change it does not keep, while the main device is off. */
export const SERVER_ALONE = 'The main device is not connected to the server.';

/** Whether an entry only asks. Somebody waits for the answer, and then it is gone. */
export function onlyAsks(entry: { kind: OutboxKind }): boolean {
    return entry.kind === 'question' || entry.kind === 'key';
}

export interface OutboxEntry {
    envelope: CommandEnvelope;
    vaultId: string;
    /** The client a server holds this for; null for a change of this device. */
    from: string | null;
    /**
     * `offline` changes are shown on the copy while they wait. A `question` is a read and a `key` the
     * request for a one-time key (`sealed.ts`): both change nothing and no journal names them.
     */
    kind: OutboxKind;
    /** An `offline` change the copy does not show: it runs only on the main device, for example a receipt. */
    waits?: true;
    /** The encrypted command, when the main device needs a secret for it. The envelope then holds the input without it. */
    sealed?: { keyId: string; text: string };
    /** Ids of the rows it creates or changes. */
    touches: string[];
    /** Earlier changes it builds on: the main device refuses it when one of them was not accepted. */
    dependsOn: string[];
    state: OutboxState;
    answer: unknown;
    changedAt: string;
}

/** A change as text. A receipt from the app is bytes, which JSON does not know. */
export function packChange(value: unknown): string {
    return JSON.stringify(value, (_key, field: unknown) =>
        field instanceof Uint8Array ? { [BYTES]: Buffer.from(field).toString('base64') } : field,
    );
}

export function unpackChange(text: string): unknown {
    return JSON.parse(text, (_key, field: unknown) => {
        const bytes = (field as Record<string, unknown> | null)?.[BYTES];
        return typeof bytes === 'string' ? new Uint8Array(Buffer.from(bytes, 'base64')) : field;
    });
}

const BYTES = '$bytes';

/**
 * What the files held when they were read last. The node looks several times a second, and a receipt that
 * waits has megabytes. Every write makes a new file, so the number of the file tells an old one.
 */
const read = new Map<string, { stamp: string; entry: OutboxEntry }>();

export class Outbox {
    readonly #dir: string;

    constructor(deviceDir: string) {
        this.#dir = join(deviceDir, 'outbox');
    }

    /** Oldest first. A file that cannot be read stays where it is and is skipped. */
    list(): OutboxEntry[] {
        if (!existsSync(this.#dir)) return [];
        return readdirSync(this.#dir)
            .filter((name) => name.endsWith('.json'))
            .sort()
            .flatMap((name) => this.get(name.slice(0, -'.json'.length)) ?? []);
    }

    get(id: string): OutboxEntry | null {
        const path = this.#file(id);
        try {
            const { ino, size, mtimeMs } = statSync(path);
            const stamp = `${ino} ${size} ${mtimeMs}`;
            const known = read.get(path);
            if (known?.stamp === stamp) return known.entry;
            const entry = unpackChange(readFileSync(path, 'utf-8')) as OutboxEntry;
            read.set(path, { stamp, entry });
            return entry;
        } catch {
            read.delete(path);
            return null;
        }
    }

    put(entry: Omit<OutboxEntry, 'changedAt'>): OutboxEntry {
        const stored = { ...entry, changedAt: new Date().toISOString() };
        const path = this.#file(entry.envelope.id);
        writePrivate(path, `${packChange(stored)}\n`);
        read.delete(path);
        return stored;
    }

    /** Change an entry; nothing happens when it is gone, because its caller gave up on it. */
    update(id: string, change: Partial<Pick<OutboxEntry, 'state' | 'answer' | 'kind' | 'waits'>>): void {
        const entry = this.get(id);
        if (entry) this.put({ ...entry, ...change });
    }

    remove(id: string): void {
        const path = this.#file(id);
        rmSync(path, { force: true });
        read.delete(path);
    }

    #file(id: string): string {
        if (!/^[0-9a-f-]{36}$/.test(id)) throw new VaultError('unknown-change', `"${id}" is not the id of a change.`);
        return join(this.#dir, `${id}.json`);
    }
}

/**
 * The copy becomes the main one: the changes it shows are its own now, so they get their journal row
 * instead of being sent. A change that waited for an answer is given up. One the copy does not show stays,
 * and the node runs it.
 */
export function bookPending(deviceDir: string, ledgerPath: string): void {
    const outbox = new Outbox(deviceDir);
    const open = outbox.list().filter((entry) => entry.from === null && !entry.waits && OPEN.includes(entry.state));
    if (open.length === 0) return;
    withStoreWrites(() => {
        const db = openLedger(ledgerPath);
        try {
            const at = new Date().toISOString();
            for (const { envelope, kind } of open) {
                if (kind !== 'offline' || getCommandById(db, envelope.id)) continue;
                const { preconditions: _checked, ...row } = envelope;
                appendCommand(db, { ...row, createdAt: row.createdAt ?? at, status: 'accepted' }, at);
            }
        } finally {
            db.close();
        }
    });
    for (const { envelope } of open) outbox.remove(envelope.id);
}

const LOCK_WAIT_MS = 30_000;

/**
 * Hold the copy still: a change of the person and a state that comes in must not overlap, or the
 * change would run twice or vanish from view.
 */
export async function withVaultLock<T>(deviceDir: string, fn: () => Promise<T>): Promise<T> {
    const path = join(deviceDir, 'vault.lock');
    for (const until = Date.now() + LOCK_WAIT_MS; ;) {
        const lock = takeProcessLock(path, 'books');
        if (lock.ok) {
            try {
                return await fn();
            } finally {
                lock.release();
            }
        }
        if (Date.now() > until) throw new VaultError('busy', 'The books are being updated. Try again.');
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

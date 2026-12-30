/**
 * The place of this instance among the paired devices (ADR 0006, "Roles").
 *
 * One device is the **main device**: the only one that changes the books, headless or with a window.
 * A **server** keeps a full copy with older states and passes it on; a **client** works on a copy.
 * An instance that never joined another is the main device of its own books, so nothing changes for
 * somebody with one device.
 *
 * The **epoch** goes up when another device takes over as the main device. A main device that meets
 * a later epoch of the same books stops changing them until the person decides (`supersededBy`).
 *
 * The state lives beside the device keys and is in no backup: a restored copy of the books must not
 * bring a role with it.
 */

import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { setStoreReadOnly } from '@steuererklaerung/store';
import { z } from 'zod';

import { devicesDir } from '../devices/files.ts';
import type { ErrorDetail } from '../lib/errors.ts';
import { writePrivate } from '../lib/private-file.ts';

export const VAULT_ROLES = ['main', 'server', 'client'] as const;
export type VaultRole = (typeof VAULT_ROLES)[number];

/** The epoch of books that never changed their main device. */
export const FIRST_EPOCH = 0;

const VaultStateSchema = z.object({
    role: z.enum(VAULT_ROLES),
    /** The id of the shared books; null until they are shared for the first time. */
    vaultId: z.string().nullable(),
    epoch: z.number().int().min(0),
    /** The device id of the main device; null on a copy that has not received a state yet. */
    mainId: z.string().nullable(),
    /** The device this one joined, a main device or a server. Null on the main device. */
    joinedAt: z.string().nullable(),
    /** The books this device led before it joined: what it had not passed on yet is offered to the new main device. */
    formerVaultId: z.string().nullable(),
    /** The copy no longer shows what was received, so the same state is taken over once more. */
    stale: z.boolean(),
    /** Set while a device that joined still holds its own books, because no state has arrived. */
    ownBooks: z.boolean(),
    /** The state of the books held here: counted up by the main device, taken over by the others. */
    version: z.number().int().min(0),
    contentId: z.string().nullable(),
    syncedAt: z.string().nullable(),
    /** Set on a main device that met a later one: it changes nothing until the person decides. */
    supersededBy: z.object({ id: z.string(), epoch: z.number().int() }).nullable(),
});
export type VaultState = z.infer<typeof VaultStateSchema>;

export type VaultErrorCode =
    | 'state-unreadable'
    | 'not-main'
    | 'not-current'
    | 'nothing-received'
    | 'already-main'
    | 'unknown-source'
    | 'bad-snapshot'
    | 'newer-app'
    | 'other-books'
    | 'joined-client'
    | 'not-connected'
    | 'no-answer'
    | 'bad-key'
    | 'bad-folder'
    | 'not-arrived'
    | 'needs-secret'
    | 'unknown-change'
    | 'already-sent'
    | 'busy';

/** A sync operation that failed for a reason worth telling the person. */
export class VaultError extends Error {
    readonly detail: ErrorDetail;
    constructor(
        readonly code: VaultErrorCode,
        message: string,
    ) {
        super(message);
        this.name = 'VaultError';
        this.detail = { code: `vault-${code}` };
    }
}

export function vaultStatePath(dir: string = devicesDir()): string {
    return join(dir, 'vault.json');
}

/** An instance that never joined another. */
export const ALONE: VaultState = {
    role: 'main',
    vaultId: null,
    epoch: FIRST_EPOCH,
    mainId: null,
    joinedAt: null,
    formerVaultId: null,
    stale: false,
    ownBooks: true,
    version: 0,
    contentId: null,
    syncedAt: null,
    supersededBy: null,
};

let cached: { path: string; mtimeMs: number; size: number; state: VaultState } | null = null;

/**
 * The state of this instance. No file means the main device of its own books; a file that cannot be
 * read is an error, because reading it as "main device" would let a copy change the books.
 */
export function readVaultState(path: string = vaultStatePath()): VaultState {
    let stat: { mtimeMs: number; size: number };
    try {
        stat = statSync(path);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ALONE;
        throw err;
    }
    if (cached?.path === path && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.state;
    let state: VaultState;
    try {
        state = VaultStateSchema.parse(JSON.parse(readFileSync(path, 'utf-8')));
    } catch (err) {
        const why = err instanceof Error ? err.message : String(err);
        throw new VaultError('state-unreadable', `The role of this device cannot be read from ${path}: ${why}`);
    }
    cached = { path, mtimeMs: stat.mtimeMs, size: stat.size, state };
    return state;
}

export function writeVaultState(state: VaultState, path: string = vaultStatePath()): VaultState {
    writePrivate(path, `${JSON.stringify(VaultStateSchema.parse(state), null, 2)}\n`);
    cached = null;
    return state;
}

/** Whether this instance may change the books. */
export function mayChangeBooks(state: VaultState = readVaultState()): boolean {
    return state.role === 'main' && state.supersededBy === null;
}

/** The epoch a command of this instance is issued under. */
export function currentEpoch(): number {
    return readVaultState().epoch;
}

/** Give the books an id, once, when a main device shares them for the first time. */
export function ensureVaultId(ownId: string, path: string = vaultStatePath()): VaultState {
    const state = readVaultState(path);
    if (state.role !== 'main' || state.vaultId !== null) return state;
    return writeVaultState({ ...state, vaultId: randomUUID(), mainId: ownId }, path);
}

/** Make the store of this process refuse writes while it is only a copy. Called once at entry. */
export function guardStore(): void {
    setStoreReadOnly(() => !mayChangeBooks());
}

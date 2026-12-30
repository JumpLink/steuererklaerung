/**
 * What a person decides about the books on several devices: join a main device, or make this device
 * the main one. The running node follows the changed state within seconds; without one the change
 * takes effect when the app or `steuer serve` starts.
 */

import { existsSync } from 'node:fs';

import { currentBackupSources } from '../actions/backup.ts';
import { runConfiguredBackup } from '../actions/backup-encrypted.ts';
import { DeviceFiles } from '../devices/files.ts';
import { deviceName, findDevice } from '../devices/manage.ts';
import {
    ALONE,
    mayChangeBooks,
    readVaultState,
    VaultError,
    vaultStatePath,
    writeVaultState,
    type VaultRole,
} from './state.ts';
import { readFolderNotes, sharedFolder } from './folder-config.ts';
import { bookPending, onlyAsks, OPEN, Outbox, PROBLEMS, withVaultLock, type OutboxState } from './outbox.ts';
import { readSyncProgress, type SyncProgress } from './progress.ts';

export interface SyncStatus {
    role: VaultRole;
    /** Whether the books are changed on this device. */
    changesBooks: boolean;
    mainDevice: { id: string; name: string } | null;
    /** The number of the state held here; 0 before the first one arrived. */
    version: number;
    syncedAt: string | null;
    /** Another device took over as the main device; this one waits for the person. */
    supersededBy: { id: string; name: string } | null;
    /** Changes made here that the main device has not confirmed yet. */
    pendingChanges: number;
    /** Changes the main device did not take; the person decides about them. */
    refusedChanges: number;
    /** The folder the books also go through (`set_shared_folder`), or null. */
    folder: {
        path: string;
        /** False while the drive is not there. */
        found: boolean;
        /** On the main device: when it last left a state there. */
        leftAt: string | null;
    } | null;
    /** What the running node says; null when none runs or this is the main device. */
    progress: SyncProgress | null;
}

export function syncStatus(files: DeviceFiles = new DeviceFiles()): SyncStatus {
    const state = readVaultState(vaultStatePath(files.dir));
    const named = (id: string): { id: string; name: string } => {
        const self = files.existingIdentity()?.deviceId === id;
        return { id, name: self ? deviceName() : (files.read().get(id)?.name ?? id) };
    };
    const folder = sharedFolder(files.dir);
    const changes = new Outbox(files.dir).list().filter((entry) => entry.from === null && !onlyAsks(entry));
    return {
        role: state.role,
        changesBooks: mayChangeBooks(state),
        mainDevice: state.mainId ? named(state.mainId) : null,
        version: state.version,
        syncedAt: state.syncedAt,
        supersededBy: state.supersededBy && named(state.supersededBy.id),
        pendingChanges: changes.filter((entry) => OPEN.includes(entry.state)).length,
        refusedChanges: changes.filter((entry) => PROBLEMS.includes(entry.state)).length,
        folder:
            folder === null
                ? null
                : {
                      path: folder,
                      found: existsSync(folder),
                      leftAt: state.role === 'main' ? (readFolderNotes(files.dir).left?.at ?? null) : null,
                  },
        progress: state.role === 'main' ? null : readSyncProgress(files.dir),
    };
}

/** A change made on this device that is not in the books of the main device, or not yet. */
export interface PendingChange {
    id: string;
    action: string;
    /** What was entered. */
    input: unknown;
    createdAt: string | null;
    state: OutboxState;
    /** Why the main device did not take it: a text, or the rows that changed there in between. */
    answer: unknown;
}

/** A receipt is megabytes nobody reads in a list. */
const withoutBytes = (input: unknown): unknown =>
    Object.fromEntries(Object.entries(input ?? {}).filter(([, value]) => !(value instanceof Uint8Array)));

/** The changes of this device that wait or were refused, oldest first. */
export function pendingChanges(files: DeviceFiles = new DeviceFiles()): PendingChange[] {
    return new Outbox(files.dir)
        .list()
        .filter((entry) => entry.from === null && entry.state !== 'settled' && !onlyAsks(entry))
        .map(({ envelope, state, answer }) => ({
            id: envelope.id,
            action: envelope.action,
            input: withoutBytes(envelope.input),
            createdAt: envelope.createdAt ?? null,
            state,
            answer,
        }));
}

/**
 * Drop a change that waits or was refused, together with the waiting ones that build on it. One that
 * is already on its way stays: the main device may have taken it.
 */
export async function discardChange(
    id: string,
    files: DeviceFiles = new DeviceFiles(),
): Promise<{ discarded: string[] }> {
    return withVaultLock(files.dir, async () => {
        const outbox = new Outbox(files.dir);
        const entry = outbox.get(id);
        if (!entry || entry.from !== null) throw new VaultError('unknown-change', 'There is no such change.');
        if (entry.state !== 'queued' && !PROBLEMS.includes(entry.state)) {
            throw new VaultError('already-sent', 'The change is already on its way to the main device.');
        }
        const discarded = new Set([id]);
        for (const later of outbox.list()) {
            if (later.state === 'queued' && later.dependsOn.some((on) => discarded.has(on))) {
                discarded.add(later.envelope.id);
            }
        }
        for (const gone of discarded) outbox.remove(gone);
        const path = vaultStatePath(files.dir);
        // The copy still shows a waiting change until the received state is taken over once more.
        if (entry.state === 'queued' && !entry.waits) writeVaultState({ ...readVaultState(path), stale: true }, path);
        return { discarded: [...discarded] };
    });
}

let backupBeforeJoin = (): Promise<{ path: string }> => runConfiguredBackup({ reason: 'before-join' });

/** The window backs up in a child process, because copying the store would stop it from drawing. */
export function installJoinBackup(backup: () => Promise<{ path: string }>): void {
    backupBeforeJoin = backup;
}

export interface JoinOptions {
    files?: DeviceFiles;
    /** Back up what is here. Tests replace it. */
    backup?: () => Promise<{ path: string }>;
}

/**
 * From now on this device holds a copy: the books of the joined device replace the ones here. They
 * are backed up first, and without that backup nothing changes.
 */
export async function joinDevice(
    query: string,
    role: Exclude<VaultRole, 'main'>,
    { files = new DeviceFiles(), backup }: JoinOptions = {},
): Promise<{ role: VaultRole; device: { id: string; name: string }; backup: string | null }> {
    const device = findDevice(files.read(), query);
    if (device.revokedAt !== undefined) {
        throw new VaultError('unknown-source', `${device.name} is revoked. Pair it again first.`);
    }
    const { manifestPath, ledgerPath } = currentBackupSources();
    const hasBooks = existsSync(manifestPath) || existsSync(ledgerPath);
    const saved = hasBooks ? await (backup ?? backupBeforeJoin)() : null;
    const path = vaultStatePath(files.dir);
    const before = readVaultState(path);
    // Books that were never shared are only here, so the person can go back to them until a state arrives.
    const ownBooks = before.ownBooks && (before.role !== 'main' || before.vaultId === null);
    const formerVaultId = before.role === 'main' ? before.vaultId : before.formerVaultId;
    writeVaultState({ ...ALONE, role, joinedAt: device.id, ownBooks, formerVaultId }, path);
    return { role, device: { id: device.id, name: device.name }, backup: saved?.path ?? null };
}

/**
 * Make this device the main device of the books it holds. On a device that joined another one and
 * received nothing yet, those are still its own. The former one stops changing them as
 * soon as the two meet; every other device joins this one by a step of its own.
 */
export function becomeMainDevice(
    files: DeviceFiles = new DeviceFiles(),
    ledgerPath: string = currentBackupSources().ledgerPath,
): { epoch: number; version: number } {
    const path = vaultStatePath(files.dir);
    const state = readVaultState(path);
    if (mayChangeBooks(state)) throw new VaultError('already-main', 'This device already is the main device.');
    if (state.role !== 'main' && state.ownBooks) {
        writeVaultState(ALONE, path);
        return { epoch: ALONE.epoch, version: ALONE.version };
    }
    if (state.role !== 'main') {
        if (state.version === 0 || state.vaultId === null) {
            throw new VaultError('nothing-received', 'This device has not received the books yet.');
        }
        const offered = readSyncProgress(files.dir)?.offered ?? 0;
        if (offered > state.version) {
            throw new VaultError(
                'not-current',
                `A newer state is available (${offered}, here ${state.version}). Wait until it is here.`,
            );
        }
    }
    if (state.role !== 'main') bookPending(files.dir, ledgerPath);
    const next = writeVaultState(
        {
            ...state,
            role: 'main',
            mainId: files.identity().deviceId,
            joinedAt: null,
            epoch: Math.max(state.epoch, state.supersededBy?.epoch ?? 0) + 1,
            supersededBy: null,
        },
        path,
    );
    return { epoch: next.epoch, version: next.version };
}

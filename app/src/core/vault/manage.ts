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
import { readSyncProgress, type SyncProgress } from './sync.ts';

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
    /** What the running node says; null when none runs or this is the main device. */
    progress: SyncProgress | null;
}

export function syncStatus(files: DeviceFiles = new DeviceFiles()): SyncStatus {
    const state = readVaultState(vaultStatePath(files.dir));
    const named = (id: string): { id: string; name: string } => {
        const self = files.existingIdentity()?.deviceId === id;
        return { id, name: self ? deviceName() : (files.read().get(id)?.name ?? id) };
    };
    return {
        role: state.role,
        changesBooks: mayChangeBooks(state),
        mainDevice: state.mainId ? named(state.mainId) : null,
        version: state.version,
        syncedAt: state.syncedAt,
        supersededBy: state.supersededBy && named(state.supersededBy.id),
        progress: state.role === 'main' ? null : readSyncProgress(files.dir),
    };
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
    const saved = hasBooks ? await (backup ?? (() => runConfiguredBackup({ reason: 'before-join' })))() : null;
    const path = vaultStatePath(files.dir);
    const before = readVaultState(path);
    // Books that were never shared are only here, so the person can go back to them until a state arrives.
    const ownBooks = before.ownBooks && (before.role !== 'main' || before.vaultId === null);
    writeVaultState({ ...ALONE, role, joinedAt: device.id, ownBooks }, path);
    return { role, device: { id: device.id, name: device.name }, backup: saved?.path ?? null };
}

/**
 * Make this device the main device of the books it holds. On a device that joined another one and
 * received nothing yet, those are still its own. The former one stops changing them as
 * soon as the two meet; every other device joins this one by a step of its own.
 */
export function becomeMainDevice(files: DeviceFiles = new DeviceFiles()): { epoch: number; version: number } {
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

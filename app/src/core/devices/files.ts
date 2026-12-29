/**
 * Where an instance keeps its device state (ADR 0006 points 15 and 16): this device's keys and the
 * list of paired devices.
 *
 * `devices/identity.json` holds the private keys, `devices/devices.json` the paired devices,
 * `devices/presence.json` who the running node is connected to. All 0600 in a 0700 directory, none
 * of it in a backup: a restored copy of the keys would be a second device with the same name.
 *
 * A headless instance may name its key file with `STEUER_DEVICE_KEY_FILE` (a systemd credential, a
 * container secret); the variable carries a PATH, never the key.
 *
 * The demo workspace and the development build have a directory of their own, and
 * {@link devicesAppId} gives them a channel of their own: neither may ever meet the real books.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { DeviceList, loadIdentity, loadOrCreateIdentity, type DeviceIdentity } from '@gjsify/peer';

import { APP_ID_NOW, buildProfile } from '../build-profile.ts';
import { isDemoMode } from '../config/demo.ts';
import type { ErrorDetail } from '../lib/errors.ts';
import { writeNote, writePrivate } from '../lib/private-file.ts';
import { takeProcessLock } from '../lib/process-lock.ts';
import { userDataDir } from '../paths.ts';

/** How this device's keys are kept in their file. */
export interface DeviceKeys {
    load(file: string): DeviceIdentity;
    loadOrCreate(file: string): DeviceIdentity;
}

let keys: DeviceKeys = { load: loadIdentity, loadOrCreate: loadOrCreateIdentity };

/** A platform with a safer place than a private file says so before anything reads the keys. */
export function keepDeviceKeysIn(store: DeviceKeys): void {
    keys = store;
}

export type DeviceErrorCode =
    | 'list-unreadable'
    | 'list-busy'
    | 'unknown-device'
    | 'ambiguous-device'
    | 'empty-name'
    | 'bad-address'
    | 'bad-code'
    | 'other-app'
    | 'own-code'
    | 'pairing-failed'
    | 'pairing-open'
    | 'node-running'
    | 'node-not-running'
    | 'not-connected';

/** A device operation that failed for a reason worth telling the person. */
export class DeviceError extends Error {
    readonly detail: ErrorDetail;
    constructor(
        readonly code: DeviceErrorCode,
        message: string,
    ) {
        super(message);
        this.name = 'DeviceError';
        this.detail = { code: `device-${code}` };
    }
}

/** The application id of the device channel: only the same kind of instance can pair. */
export function devicesAppId(): string {
    return isDemoMode() ? `${APP_ID_NOW}.Demo` : APP_ID_NOW;
}

/** The directory of the device state for this build and workspace. */
export function devicesDir(): string {
    const suffix = isDemoMode() ? '-demo' : buildProfile === 'development' ? '-devel' : '';
    return join(userDataDir(), `devices${suffix}`);
}

/** What the running node last said about one paired device. */
export interface DevicePresence {
    id: string;
    connected: boolean;
    /** Epoch ms of the last connection, if there was one. */
    lastSeen: number | null;
    /** The app version the device reported, once connected. */
    appVersion: string | null;
}

/** A presence file older than this belongs to a node that is gone: nobody is connected. */
export const PRESENCE_FRESH_MS = 20_000;

export class DeviceFiles {
    readonly dir: string;
    readonly identityFile: string;
    readonly listFile: string;
    readonly presenceFile: string;
    /** Where another process asks the node for a pairing code (`pairing-desk.ts`). */
    readonly pairingFile: string;
    /** Held by the one process that runs this instance's node. */
    readonly nodeLock: string;
    readonly #listLock: string;

    constructor(dir: string = devicesDir(), identityFile: string | undefined = process.env.STEUER_DEVICE_KEY_FILE) {
        this.dir = dir;
        this.identityFile = identityFile || join(dir, 'identity.json');
        this.listFile = join(dir, 'devices.json');
        this.presenceFile = join(dir, 'presence.json');
        this.pairingFile = join(dir, 'pairing.json');
        this.nodeLock = join(dir, 'node.lock');
        this.#listLock = join(dir, 'devices.lock');
    }

    /** This device's keys; made on first use. */
    identity(): DeviceIdentity {
        return keys.loadOrCreate(this.identityFile);
    }

    /** This device's keys, or null while there are none — for a read, which must not make them. */
    existingIdentity(): DeviceIdentity | null {
        return existsSync(this.identityFile) ? keys.load(this.identityFile) : null;
    }

    /**
     * The paired devices. A missing file is an empty list; an unreadable one is an error, because
     * reading it as empty would let the next write drop every device and every revocation.
     */
    read(): DeviceList {
        if (!existsSync(this.listFile)) return new DeviceList();
        try {
            return DeviceList.fromJSON(readFileSync(this.listFile, 'utf-8'));
        } catch (err) {
            const why = err instanceof Error ? err.message : String(err);
            throw new DeviceError('list-unreadable', `The device list ${this.listFile} cannot be read: ${why}`);
        }
    }

    /**
     * Change the list: read it fresh, let `fn` change it, write it — under a lock, so a pairing in
     * the node and a revocation from the terminal cannot overwrite each other. `fn` may return
     * another list to store instead.
     */
    change<T>(fn: (list: DeviceList) => { result: T; list?: DeviceList }): T {
        const lock = takeProcessLock(this.#listLock, 'device list');
        if (!lock.ok) {
            throw new DeviceError('list-busy', 'Another process is changing the device list. Try again.');
        }
        try {
            const list = this.read();
            const { result, list: next } = fn(list);
            writePrivate(this.listFile, `${JSON.stringify((next ?? list).toJSON(), null, 2)}\n`);
            return result;
        } finally {
            lock.release();
        }
    }

    /** What the node wrote. A stale file keeps the last-seen times and says nobody is connected. */
    presence(now: number = Date.now()): { running: boolean; devices: DevicePresence[] } {
        try {
            const file = JSON.parse(readFileSync(this.presenceFile, 'utf-8')) as {
                writtenAt: number;
                devices: DevicePresence[];
            };
            const running = Math.abs(now - file.writtenAt) <= PRESENCE_FRESH_MS;
            return { running, devices: file.devices.map((d) => ({ ...d, connected: running && d.connected })) };
        } catch {
            return { running: false, devices: [] };
        }
    }

    writePresence(devices: readonly DevicePresence[], now: number = Date.now()): void {
        writeNote(this.presenceFile, `${JSON.stringify({ writtenAt: now, devices })}\n`);
    }
}

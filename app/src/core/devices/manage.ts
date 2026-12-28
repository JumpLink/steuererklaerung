/**
 * What a person does with the paired devices: list, rename, give an address, revoke, pair with the
 * code another device shows. The catalog wraps these functions, so the CLI, the app and the
 * headless instance run the same code.
 *
 * A running node picks a changed list up within seconds (`DeviceNode`).
 */

import { hostname } from 'node:os';

import { DeviceList, PeerEndpoint, parsePairingUri, type Device, type PairingPayload } from '@gjsify/peer';

import { DeviceError, DeviceFiles, devicesAppId } from './files.ts';

/** One paired device as a surface shows it. No key material. */
export interface DeviceView {
    id: string;
    name: string;
    connected: boolean;
    revoked: boolean;
    pairedAt: string;
    lastSeen: string | null;
    appVersion: string | null;
    addresses: string[];
}

export interface DeviceOverview {
    /** This device, or null while it has no keys (nothing was ever paired here). */
    self: { id: string; name: string; fingerprint: string } | null;
    /** Whether a process of this instance runs the node right now. */
    nodeRunning: boolean;
    devices: DeviceView[];
}

/** The name this device shows the others. */
export function deviceName(): string {
    return process.env.STEUER_DEVICE_NAME?.trim() || hostname();
}

const iso = (ms: number | null | undefined): string | null => (ms ? new Date(ms).toISOString() : null);

export function listDevices(files: DeviceFiles = new DeviceFiles()): DeviceOverview {
    const identity = files.existingIdentity();
    const presence = files.presence();
    const seen = new Map(presence.devices.map((d) => [d.id, d]));
    return {
        self: identity && { id: identity.deviceId, name: deviceName(), fingerprint: identity.fingerprint },
        nodeRunning: presence.running,
        devices: files
            .read()
            .list()
            .map((d) => {
                const p = seen.get(d.id);
                const revoked = d.revokedAt !== undefined;
                return {
                    id: d.id,
                    name: d.name,
                    connected: !revoked && p?.connected === true,
                    revoked,
                    pairedAt: new Date(d.addedAt).toISOString(),
                    lastSeen: iso(p?.lastSeen ?? d.lastSeen),
                    appVersion: p?.appVersion ?? null,
                    addresses: d.addresses,
                };
            }),
    };
}

/**
 * A name another device gave itself, safe to print: no control, format or line characters (a
 * terminal escape, a reversed text direction), and not longer than a row can show.
 */
export function cleanName(name: string): string {
    const clean = name
        .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
        .trim()
        .slice(0, 64);
    return clean || 'unnamed device';
}

/** A start of an id shorter than this is not taken as one: it would match by accident. */
const MIN_ID_START = 6;

/**
 * A device by its id, a unique start of it (six characters or more), or its exact name. A query that
 * fits the id of one device and the name of another is refused, never decided: the caller may be
 * about to revoke it.
 */
export function findDevice(list: DeviceList, query: string): Device {
    const q = query.trim().toLowerCase();
    const devices = list.list();
    const exact = devices.find((d) => d.id === q);
    if (exact) return exact;
    const found = devices.filter(
        (d) => (q.length >= MIN_ID_START && d.id.startsWith(q)) || (q !== '' && d.name.toLowerCase() === q),
    );
    if (found.length === 1) return found[0];
    if (found.length === 0) throw new DeviceError('unknown-device', `There is no paired device "${query}".`);
    throw new DeviceError(
        'ambiguous-device',
        `"${query}" matches more than one device: ${found.map((d) => d.id).join(', ')}.`,
    );
}

/** `host:port`, with an IPv6 host in brackets. */
const ADDRESS = /^(\[[0-9a-f:.]+\]|[^\s:[\]]+):(\d{1,5})$/i;

function checkedAddress(address: string): string {
    const port = Number(ADDRESS.exec(address.trim())?.[2]);
    if (!(port >= 1 && port <= 65_535)) {
        throw new DeviceError('bad-address', `"${address}" is not an address. Write it as host:port.`);
    }
    return address.trim();
}

export interface DeviceChange {
    name?: string;
    /** Another address the device is reached at, for a VPN or a port forward. */
    addAddress?: string;
    removeAddress?: string;
}

export function updateDevice(
    query: string,
    change: DeviceChange,
    files: DeviceFiles = new DeviceFiles(),
): { id: string; name: string; addresses: string[] } {
    return files.change((list) => {
        const { id } = findDevice(list, query);
        if (change.addAddress !== undefined) list.addAddress(id, checkedAddress(change.addAddress));
        if (change.removeAddress !== undefined) list.removeAddress(id, change.removeAddress.trim());
        // The package's list has no rename, so the change goes through its file form.
        const file = list.toJSON();
        const device = file.devices.find((d) => d.id === id)!;
        if (change.name !== undefined) {
            if (change.name.trim() === '') throw new DeviceError('empty-name', 'A device needs a name.');
            device.name = cleanName(change.name);
        }
        return {
            list: DeviceList.fromJSON(file),
            result: { id, name: device.name, addresses: device.addresses },
        };
    });
}

/** Refuse a device from now on. The entry stays, so the device stays recognised and refused. */
export function revokeDevice(query: string, files: DeviceFiles = new DeviceFiles()): { id: string; name: string } {
    return files.change((list) => {
        const { id, name } = findDevice(list, query);
        list.revoke(id);
        return { result: { id, name } };
    });
}

/** Store a device that just proved the pairing secret, replacing an older entry of the same device. */
export function storePairedDevice(device: Device, files: DeviceFiles): void {
    files.change((list) => {
        list.add({
            id: device.id,
            name: cleanName(device.name),
            fingerprint: device.fingerprint,
            publicKey: device.publicKey,
            addresses: device.addresses,
        });
        return { result: undefined };
    });
}

function parseCode(code: string, ownId: string): PairingPayload {
    let payload: PairingPayload;
    try {
        // The keyboard of a phone writes the first letter as a capital, and a scheme knows no case.
        payload = parsePairingUri(code.trim().replace(/^[^:]*:/, (scheme) => scheme.toLowerCase()));
    } catch (err) {
        throw new DeviceError('bad-code', `That is not a pairing code: ${(err as Error).message}`);
    }
    if (payload.app !== devicesAppId()) {
        throw new DeviceError('other-app', `This code belongs to ${payload.app}, not to ${devicesAppId()}.`);
    }
    if (payload.id === ownId) throw new DeviceError('own-code', 'This is the code of this device itself.');
    return payload;
}

/**
 * Pair with the device that shows `code`: dial it, check its certificate against the code, prove
 * the secret. Both sides keep the other's key afterwards; no data moves.
 */
export async function pairWithCode(
    code: string,
    files: DeviceFiles = new DeviceFiles(),
): Promise<{ id: string; name: string }> {
    const identity = files.identity();
    const payload = parseCode(code, identity.deviceId);
    const endpoint = new PeerEndpoint({
        identity,
        app: devicesAppId(),
        name: deviceName(),
        devices: new DeviceList(),
    });
    let device: Device;
    try {
        device = await endpoint.pair(payload);
    } catch (err) {
        throw new DeviceError('pairing-failed', `Pairing failed: ${(err as Error).message}`);
    } finally {
        await endpoint.close().catch(() => undefined);
    }
    storePairedDevice(device, files);
    return { id: device.id, name: cleanName(device.name) };
}

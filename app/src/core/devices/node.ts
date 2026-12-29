/**
 * The device node: the one long-lived part that keeps this instance reachable for its paired
 * devices (ADR 0006 points 16 to 18). The headless `steuer serve` and the desktop app run this same
 * class; what differs is only who starts it.
 *
 * It listens, announces itself in the local network, keeps one link to every paired device and
 * shows a pairing code on request. Keys, pairing, the beacon, mutual TLS and reconnecting are
 * `@gjsify/peer`'s; this class decides which devices are linked and what they may ask.
 *
 * One node per data directory: a lock file keeps the app and `steuer serve` from both answering for
 * the same device id.
 */

import { networkInterfaces } from 'node:os';

import {
    BeaconService,
    CandidateBook,
    PairingSession,
    PAIRING_TTL_MS,
    PeerEndpoint,
    PeerLink,
    RpcError,
    type BeaconOptions,
    type Channel,
    type Device,
    type DeviceIdentity,
    type DeviceList,
    type PeerLinkOptions,
} from '@gjsify/peer';
import { SCHEMA_VERSION } from '@steuererklaerung/store';

import { takeProcessLock } from '../lib/process-lock.ts';
import { DeviceError, DeviceFiles, devicesAppId, type DevicePresence } from './files.ts';
import { cleanName, deviceName, storePairedDevice } from './manage.ts';
import { PairingDesk } from './pairing-desk.ts';

/**
 * The port an instance listens on. Fixed, so the address in a pairing code still works after a
 * restart, and a port forward or a firewall rule has something to name.
 */
export const DEVICE_PORT = 47_620;

/** The version of the messages between two instances. */
export const DEVICE_PROTOCOL = 1;

/** What two instances tell each other when they connect. No business data. */
export interface DeviceHello {
    protocol: number;
    appVersion: string;
    ledgerSchema: number;
}

const METHOD_HELLO = 'device.hello';

/** How often the node looks at the device list, which other processes change. */
const REFRESH_MS = 3_000;
/** How often it looks whether somebody asks for a pairing code. */
const DESK_MS = 500;
/** The presence file is written again after this long even when nothing changed, to stay fresh. */
const PRESENCE_REWRITE_MS = 9_000;
/** `@gjsify/peer` announces every 5 s by default; a paired device is found soon enough with less. */
const BEACON_INTERVAL_MS = 15_000;

/** A part of the app that talks to the paired devices over the node's channels. */
export interface NodeService {
    /** The methods it answers. The node checks who asks. */
    readonly methods: readonly string[];
    /** A paired device is connected. */
    attach(channel: Channel): Promise<void>;
    answer(method: string, params: unknown, channel: Channel): unknown;
    /** Called on every refresh of the node. */
    tick(): void;
    stop(): Promise<void>;
}

export interface DeviceNodeOptions {
    appVersion: string;
    services?: readonly NodeService[];
    files?: DeviceFiles;
    /** The port to listen on, {@link DEVICE_PORT} by default; 0 takes any free one. */
    port?: number;
    /** The address to listen on; every interface by default, because the devices are elsewhere. */
    host?: string;
    /** The addresses a pairing code offers. Default: `host`, or all of this machine's own when it listens on every one. */
    addresses?: (port: number) => string[];
    /** `false` sends and hears no announcements. */
    beacon?: false | Partial<Pick<BeaconOptions, 'beaconPort' | 'sendPort' | 'intervalMs' | 'targets' | 'ipv4Only'>>;
    link?: Partial<Omit<PeerLinkOptions, 'candidates'>>;
    refreshMs?: number;
    log?: (line: string) => void;
}

/** An open pairing: show `uri` as a QR code or as text. */
export interface PairingOffer {
    uri: string;
    expiresAt: Date;
    /** The device that paired, or null when the code expired, was burned or was cancelled. */
    done: Promise<{ id: string; name: string } | null>;
    cancel: () => void;
}

const EVERY_ADDRESS = '0.0.0.0';

/** This machine's own IPv4 addresses with the port: what a pairing code offers to dial. */
export function ownAddresses(port: number): string[] {
    return Object.values(networkInterfaces())
        .flatMap((entries) => entries ?? [])
        .filter((entry) => !entry.internal && entry.family === 'IPv4')
        .map((entry) => `${entry.address}:${port}`);
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** An app version as another device may state it: it is printed and shown, so nothing else passes. */
const VERSION = /^[0-9A-Za-z.+-]{1,64}$/;

/** The hello of another device, or null when it is not one. */
export function parseHello(value: unknown): DeviceHello | null {
    const v = value as Partial<DeviceHello> | null;
    if (typeof v !== 'object' || v === null) return null;
    if (!Number.isInteger(v.protocol) || !Number.isInteger(v.ledgerSchema)) return null;
    if (typeof v.appVersion !== 'string' || !VERSION.test(v.appVersion)) return null;
    return { protocol: v.protocol!, appVersion: v.appVersion, ledgerSchema: v.ledgerSchema! };
}

export class DeviceNode {
    readonly #options: DeviceNodeOptions;
    readonly #files: DeviceFiles;
    readonly #links = new Map<string, PeerLink>();
    readonly #desk: PairingDesk;
    readonly #hellos = new Map<string, DeviceHello>();
    /** Per device, the addresses the list file had when it was last read. */
    readonly #listed = new Map<string, string[]>();
    #identity!: DeviceIdentity;
    #devices!: DeviceList;
    #endpoint!: PeerEndpoint;
    #candidates!: CandidateBook;
    #beacon: BeaconService | undefined;
    #timer: ReturnType<typeof setInterval> | undefined;
    #deskTimer: ReturnType<typeof setInterval> | undefined;
    #release: (() => void) | undefined;
    #pairing: { session: PairingSession; paired: (device: Device) => void; end: () => void } | undefined;
    #presence = { said: '', at: 0 };
    #port = 0;

    constructor(options: DeviceNodeOptions) {
        this.#options = options;
        this.#files = options.files ?? new DeviceFiles();
        this.#desk = new PairingDesk(this.#files, () => this.openPairing());
    }

    get #services(): readonly NodeService[] {
        return this.#options.services ?? [];
    }

    get port(): number {
        return this.#port;
    }

    get deviceId(): string {
        return this.#identity.deviceId;
    }

    /** Listen, announce and link. Throws `node-running` when another process already runs the node. */
    async start(): Promise<void> {
        const lock = takeProcessLock(this.#files.nodeLock, 'device node');
        if (!lock.ok) {
            const by = lock.holder ? ` (process ${lock.holder.pid})` : '';
            throw new DeviceError('node-running', `Another process already runs the device node${by}.`);
        }
        this.#release = lock.release;
        try {
            this.#identity = this.#files.identity();
            this.#devices = this.#files.read();
            this.#candidates = new CandidateBook(this.#devices);
            this.#endpoint = new PeerEndpoint({
                identity: this.#identity,
                app: devicesAppId(),
                name: deviceName(),
                devices: this.#devices,
                pairing: () => this.#pairing?.session,
                handler: (method, params, { channel }) => this.#answer(method, params, channel),
            });
            this.#endpoint.on('channel', (channel: Channel) => void this.#greet(channel));
            this.#endpoint.on('paired', (device: Device) => this.#onPaired(device));
            this.#port = await this.#endpoint.listen(
                this.#options.port ?? DEVICE_PORT,
                this.#options.host ?? EVERY_ADDRESS,
            );
            await this.#startBeacon();
        } catch (err) {
            await this.stop();
            throw err;
        }
        this.#link();
        this.#writePresence();
        this.#timer = setInterval(() => this.refresh(), this.#options.refreshMs ?? REFRESH_MS);
        this.#deskTimer = setInterval(() => this.#desk.look(), DESK_MS);
    }

    async stop(): Promise<void> {
        if (!this.#release) return;
        clearInterval(this.#timer);
        clearInterval(this.#deskTimer);
        this.#desk.close();
        for (const service of this.#services) await service.stop();
        this.#pairing?.end();
        this.#beacon?.stop();
        for (const link of this.#links.values()) link.stop();
        this.#links.clear();
        await this.#endpoint?.close().catch(() => undefined);
        if (this.#port) {
            this.#writePresence();
            // As old, so that nobody waits for this node: another process may start one right away.
            this.#files.writePresence(this.#files.presence().devices, 0);
        }
        this.#release();
        this.#release = undefined;
    }

    /** A node that listens on one address answers on no other. */
    #offeredAddresses(): string[] {
        const { addresses = ownAddresses, host = EVERY_ADDRESS } = this.#options;
        if (host === EVERY_ADDRESS || host === '::' || this.#options.addresses) return addresses(this.#port);
        return [`${host.includes(':') ? `[${host}]` : host}:${this.#port}`];
    }

    /**
     * Show a pairing code: good for one device and five minutes. The code carries this node's own
     * address, so the new device can come back to it later.
     */
    openPairing(): PairingOffer {
        if (this.#pairing?.session.state === 'open') {
            throw new DeviceError('pairing-open', 'A pairing code is already open.');
        }
        // A device that is already connected holds the session itself, so forgetting the session here
        // would not stop it. Ending the offer therefore expires the session.
        let ended = false;
        const session = new PairingSession({
            now: () => (ended ? Number.POSITIVE_INFINITY : Date.now()),
            app: devicesAppId(),
            deviceId: this.#identity.deviceId,
            fingerprint: this.#identity.fingerprint,
            name: deviceName(),
            addresses: this.#offeredAddresses(),
        });
        let finish!: (device: { id: string; name: string } | null) => void;
        const done = new Promise<{ id: string; name: string } | null>((resolve) => (finish = resolve));
        const end = (): void => {
            ended = true;
            if (this.#pairing === pairing) this.#pairing = undefined;
            finish(null);
        };
        const pairing = {
            session,
            end,
            paired: (device: Device) => finish({ id: device.id, name: cleanName(device.name) }),
        };
        this.#pairing = pairing;
        // A burned or expired session says nothing by itself.
        const watch = setInterval(() => {
            if (session.state === 'burned' || session.state === 'expired') end();
        }, 250);
        void done.then(() => {
            clearInterval(watch);
            if (this.#pairing === pairing) this.#pairing = undefined;
        });
        return { uri: session.uri, expiresAt: new Date(Date.now() + PAIRING_TTL_MS), done, cancel: end };
    }

    /** Whether a channel to this device is open. */
    connected(deviceId: string): boolean {
        return this.#endpoint.channelFor(deviceId)?.isOpen === true;
    }

    /** What a connected device said about itself. */
    helloOf(deviceId: string): DeviceHello | undefined {
        return this.#hellos.get(deviceId);
    }

    /** Take over what another process changed in the device list, and say who is connected. */
    refresh(): void {
        try {
            this.#merge(this.#files.read());
            this.#link();
            this.#writePresence();
            for (const service of this.#services) service.tick();
        } catch (err) {
            // An unreadable list changes nothing: the node keeps what it last knew.
            this.#log(messageOf(err));
        }
    }

    #merge(file: DeviceList): void {
        const known = new Set<string>();
        for (const device of file.list()) {
            known.add(device.id);
            const own = this.#devices.get(device.id);
            const pairedAgain = own?.revokedAt !== undefined && device.revokedAt === undefined;
            if (!own || pairedAgain) this.#devices.add(device);
            if (device.revokedAt !== undefined && own?.revokedAt === undefined) this.#devices.revoke(device.id);
            for (const address of device.addresses) this.#devices.addAddress(device.id, address);
            // Only what the person removed goes: the node also remembers addresses that worked.
            for (const address of this.#listed.get(device.id) ?? []) {
                if (!device.addresses.includes(address)) this.#devices.removeAddress(device.id, address);
            }
            this.#listed.set(device.id, device.addresses);
        }
        // A device that vanished from the file is refused: nobody is trusted who is not listed.
        for (const { id } of this.#devices.list()) if (!known.has(id)) this.#devices.revoke(id);
    }

    #link(): void {
        for (const device of this.#devices.list()) {
            const link = this.#links.get(device.id);
            if (device.revokedAt !== undefined) {
                link?.stop();
                this.#links.delete(device.id);
                // A connection that was still in its handshake when the device was revoked.
                this.#endpoint.channelFor(device.id)?.close('revoked');
            } else if (!link) {
                const added = new PeerLink(this.#endpoint, device.id, {
                    ...this.#options.link,
                    candidates: () => this.#candidates.candidates(device.id),
                });
                this.#links.set(device.id, added);
                added.start().catch((err: unknown) => this.#log(`${device.name}: ${messageOf(err)}`));
            }
        }
    }

    async #startBeacon(): Promise<void> {
        if (this.#options.beacon === false) return;
        const beacon = new BeaconService({
            intervalMs: BEACON_INTERVAL_MS,
            ...this.#options.beacon,
            identity: this.#identity,
            app: devicesAppId(),
            devices: this.#devices,
            port: () => this.#port,
        });
        beacon.on('error', (err: unknown) => this.#log(`announcement: ${messageOf(err)}`));
        beacon.on('discovered', (device: Device, address: string) => {
            this.#candidates.seen(device.id, address);
            if (!this.connected(device.id)) this.#links.get(device.id)?.reconnectNow('discovered');
        });
        try {
            await beacon.start();
            this.#beacon = beacon;
        } catch (err) {
            // Without announcements the known addresses still work, so the node goes on.
            this.#log(`no announcements in the local network: ${messageOf(err)}`);
        }
    }

    #onPaired(device: Device): void {
        const name = cleanName(device.name);
        const pairing = this.#pairing;
        try {
            if (!pairing) throw new Error('the pairing code was cancelled');
            storePairedDevice(device, this.#files);
        } catch (err) {
            // Not stored means not paired: the other side's next connection is refused.
            this.#devices.revoke(device.id);
            this.#log(`${name} was not paired: ${messageOf(err)}`);
            pairing?.end();
            return;
        }
        this.#devices.add({ ...device, name });
        this.#link();
        pairing.paired(device);
    }

    /** Whether the device may talk to this one now, by the list and not by what the channel remembers. */
    #trusts(deviceId: string): boolean {
        const device = this.#devices.get(deviceId);
        return device !== undefined && device.revokedAt === undefined;
    }

    #answer(method: string, params: unknown, channel: Channel): unknown {
        if (!this.#trusts(channel.device.id)) throw new RpcError('forbidden', 'This device is revoked.');
        if (method === METHOD_HELLO) return this.#hello();
        const service = this.#services.find((s) => s.methods.includes(method));
        if (service) return service.answer(method, params, channel);
        throw new RpcError('unknown-method', `There is no method ${method}.`);
    }

    #hello(): DeviceHello {
        return {
            protocol: DEVICE_PROTOCOL,
            appVersion: this.#options.appVersion,
            ledgerSchema: SCHEMA_VERSION,
        };
    }

    async #greet(channel: Channel): Promise<void> {
        const { id } = channel.device;
        // The certificate was checked before the handshake ended; the device may be revoked since.
        if (!this.#trusts(id)) return channel.close('revoked');
        const name = cleanName(channel.device.name);
        channel.once('close', () => this.#writePresence());
        this.#writePresence();
        try {
            const hello = parseHello(await channel.request(METHOD_HELLO));
            if (!hello) throw new Error('it did not say what it is');
            this.#hellos.set(id, hello);
            this.#log(`${name}: connected (${hello.appVersion})`);
            for (const service of this.#services) await service.attach(channel);
        } catch (err) {
            this.#log(`${name}: ${messageOf(err)}`);
        }
        this.#writePresence();
    }

    #writePresence(): void {
        if (!this.#release) return;
        const before = new Map(this.#files.presence().devices.map((d) => [d.id, d]));
        const devices: DevicePresence[] = this.#devices.list().map((d) => {
            const connected = this.connected(d.id);
            const lastSeen = connected ? Date.now() : Math.max(d.lastSeen ?? 0, before.get(d.id)?.lastSeen ?? 0);
            return {
                id: d.id,
                connected,
                lastSeen: lastSeen || null,
                appVersion: this.#hellos.get(d.id)?.appVersion ?? before.get(d.id)?.appVersion ?? null,
            };
        });
        const said = JSON.stringify(devices.map((d) => [d.id, d.connected, d.appVersion]));
        if (said === this.#presence.said && Date.now() - this.#presence.at < PRESENCE_REWRITE_MS) return;
        try {
            this.#files.writePresence(devices);
            this.#presence = { said, at: Date.now() };
        } catch (err) {
            this.#log(`presence not written: ${messageOf(err)}`);
        }
    }

    /** A line may quote the other device (its name, its error), so nothing a terminal acts on passes. */
    #log(line: string): void {
        this.#options.log?.(line.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' '));
    }
}

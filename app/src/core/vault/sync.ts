/**
 * The books on several devices: the part of the device node that announces, sends and receives
 * states (ADR 0006, "State transfer"). The same class runs on the main device, a server and a
 * client; what it does follows from the role in {@link readVaultState}, read again on every step,
 * so joining or taking over needs no restart.
 *
 * Two devices tell each other their {@link VaultAnnouncement} when they connect and whenever it
 * changes. A copy that hears of a newer state asks for its list, then for the files it lacks, and
 * takes them over. It accepts a state from the main device itself or from a server that names the
 * same main device.
 */

import { createHash } from 'node:crypto';
import {
    createReadStream,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
} from 'node:fs';
import { join } from 'node:path';

import { RpcError, type BlobDecision, type Channel, type Device, type DeviceIdentity } from '@gjsify/peer';
import { z } from 'zod';

import { currentBackupSources, type BackupSources } from '../actions/backup.ts';
import { runConfiguredBackup } from '../actions/backup-encrypted.ts';
import { loadUserSettings } from '../config/user-settings.ts';
import type { NodeService } from '../devices/node.ts';
import { writePrivate } from '../lib/private-file.ts';
import { applySnapshot, assertReadable } from './apply.ts';
import {
    buildSnapshot,
    HashCache,
    heldSnapshot,
    holdSnapshot,
    LEDGER_FILE,
    LIST_FILE,
    parseSnapshotList,
    sharedFingerprint,
    vaultTarget,
    type Snapshot,
    type SnapshotFile,
} from './snapshot.ts';
import {
    ensureVaultId,
    mayChangeBooks,
    readVaultState,
    VAULT_ROLES,
    VaultError,
    vaultStatePath,
    writeVaultState,
    type VaultState,
} from './state.ts';

const METHOD_STATE = 'vault.state';
const METHOD_FETCH = 'vault.fetch';
const TOPIC_STATE = 'vault.state';

/** A list of files is text about files, never larger than this. */
const MAX_LIST_BYTES = 64 * 1024 * 1024;
/** How long the other device may take to start sending a file: it hashes a large one first. */
const OFFER_TIMEOUT_MS = 120_000;
/** A server backs its copy up at most this often; how many are kept is the person's setting. */
const SERVER_BACKUP_MS = 24 * 60 * 60 * 1000;
/** The status file is older than this only when no node runs. */
export const STATUS_FRESH_MS = 20_000;

const AnnouncementSchema = z.object({
    role: z.enum(VAULT_ROLES),
    vaultId: z.string().min(1).max(64).nullable(),
    mainId: z.string().min(1).max(64).nullable(),
    epoch: z.number().int().min(0),
    /** The newest state this device can hand out; 0 when it has none. */
    version: z.number().int().min(0),
});
/**
 * How far the epoch of a new main device may be ahead. Without a bound a made-up number would leave
 * the person no higher one to take the books back with.
 */
const MAX_EPOCH_STEP = 1_000;
/** What a device says about its copy of the books. No business data. */
export type VaultAnnouncement = z.infer<typeof AnnouncementSchema>;

/** What the running node last did, for `get_sync_status`. */
export interface SyncProgress {
    writtenAt: number;
    /** The device a state comes from, or null while none is connected. */
    source: { id: string; name: string } | null;
    /** The newest version that device offers. */
    offered: number | null;
    receiving: { files: number; of: number } | null;
    error: { code: string; message: string; at: string } | null;
}

interface Expected {
    /** The name of the blob: the path of the file. */
    path: string;
    maxBytes: number;
    tid?: string;
    resolve(path: string): void;
    reject(err: Error): void;
}

export interface VaultSyncOptions {
    /** The directory of the device state. */
    dir: string;
    identity: () => DeviceIdentity;
    sources?: () => BackupSources;
    /** Back the copy up on a server. Tests replace it. */
    backup?: () => Promise<unknown>;
    log?: (line: string) => void;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function backupOncePerDay(): Promise<void> {
    const last = Date.parse(loadUserSettings().backup.lastAt ?? '');
    if (Number.isNaN(last) || Date.now() - last >= SERVER_BACKUP_MS) await runConfiguredBackup({ reason: 'server' });
}

export class VaultSync implements NodeService {
    readonly methods = [METHOD_STATE, METHOD_FETCH];
    readonly #options: VaultSyncOptions;
    readonly #statePath: string;
    readonly #hashes = new HashCache();
    readonly #peers = new Map<string, { channel: Channel; said: VaultAnnouncement }>();
    readonly #expected = new Map<Channel, Expected>();
    /** The states this device hands out, newest last. The one before stays for a transfer under way. */
    #offers: Snapshot[] = [];
    #built = { seen: '', done: '' };
    #busy: Promise<void> | undefined;
    #progress: Omit<SyncProgress, 'writtenAt'> = { source: null, offered: null, receiving: null, error: null };
    #announced = '';
    #told = { said: '', at: 0 };
    #stopped = false;

    constructor(options: VaultSyncOptions) {
        this.#options = options;
        this.#statePath = vaultStatePath(options.dir);
    }

    get #sources(): BackupSources {
        return (this.#options.sources ?? currentBackupSources)();
    }

    /** A paired device is connected: exchange what each side holds. */
    async attach(channel: Channel): Promise<void> {
        channel.onBlobOffer((offer): BlobDecision => {
            const expected = this.#expected.get(channel);
            if (!expected || expected.tid || offer.name !== expected.path)
                return { accept: false, why: 'not asked for' };
            expected.tid = offer.tid;
            return { accept: true, dir: this.#incoming(), maxBytes: expected.maxBytes };
        });
        channel.onBlobDone((result) => {
            const expected = this.#expected.get(channel);
            if (!expected || expected.tid !== result.tid) return;
            if ('error' in result) expected.reject(new Error(result.error));
            else expected.resolve(result.path);
        });
        channel.on('event', (topic: string, data: unknown) => {
            if (topic === TOPIC_STATE) this.#heard(channel, data);
        });
        channel.once('close', () => {
            this.#expected.get(channel)?.reject(new Error('the connection closed'));
            if (this.#peers.get(channel.device.id)?.channel === channel) this.#peers.delete(channel.device.id);
        });
        this.#heard(channel, await channel.request(METHOD_STATE, this.#announcement()));
    }

    answer(method: string, params: unknown, channel: Channel): unknown {
        if (method === METHOD_STATE) {
            this.#heard(channel, params);
            return this.#announcement();
        }
        const { version, path } = z.object({ version: z.number(), path: z.string() }).parse(params);
        const offer = this.#offers.find((o) => o.list.version === version);
        const file = offer?.file(path);
        if (!file || !existsSync(file)) throw new RpcError('gone', 'This state is no longer offered.');
        channel.sendBlob({ name: path, size: statSync(file).size }, file).catch((err: unknown) => {
            this.#log(`${channel.device.name}: ${path} was not sent: ${messageOf(err)}`);
        });
        return { ok: true };
    }

    /** Called every few seconds by the node. */
    tick(): void {
        this.#busy ??= this.#step()
            .catch((err: unknown) => this.#fail(err))
            .finally(() => {
                this.#busy = undefined;
                if (!this.#stopped) this.#tell();
            });
    }

    async stop(): Promise<void> {
        this.#stopped = true;
        for (const expected of this.#expected.values()) expected.reject(new Error('the app is closing'));
        await this.#busy;
        // Copies of the books are not left lying around; what a server holds is its task.
        this.#offers = [];
        this.#removeOldOffers();
    }

    #announcement(): VaultAnnouncement {
        const { role, vaultId, mainId, epoch } = readVaultState(this.#statePath);
        const offer = this.#offers.at(-1)?.list;
        // A state built before this device took over, or before it joined another, is not on offer.
        const valid = offer?.vaultId === vaultId && offer?.mainId === mainId && offer?.epoch === epoch;
        return { role, vaultId, mainId, epoch, version: valid ? offer!.version : 0 };
    }

    #heard(channel: Channel, data: unknown): void {
        const parsed = AnnouncementSchema.safeParse(data);
        if (!parsed.success) return this.#log(`${channel.device.name}: it did not say what it holds`);
        this.#peers.set(channel.device.id, { channel, said: parsed.data });
        this.#noticeLaterMain(channel.device, parsed.data);
        this.tick();
    }

    /** Two main devices of the same books: the one of the earlier epoch stops, both at the same epoch. */
    #noticeLaterMain(device: Device, said: VaultAnnouncement): void {
        const own = readVaultState(this.#statePath);
        if (!mayChangeBooks(own) || own.vaultId === null || said.vaultId !== own.vaultId) return;
        if (said.role !== 'main' || said.mainId !== device.id || said.epoch < own.epoch) return;
        if (said.epoch > own.epoch + MAX_EPOCH_STEP) return;
        writeVaultState({ ...own, supersededBy: { id: device.id, epoch: said.epoch } }, this.#statePath);
        this.#log(`${device.name} is the main device now. This device no longer changes the books.`);
    }

    async #step(): Promise<void> {
        if (this.#stopped) return;
        const { role } = readVaultState(this.#statePath);
        if (role !== 'main') await this.#follow();
        if (role !== 'client') await this.#offer();
        this.#announce();
    }

    /** Tell every connected device when this one has another role or another state than it said last. */
    #announce(): void {
        const announcement = this.#announcement();
        const said = JSON.stringify(announcement);
        if (said === this.#announced) return;
        this.#announced = said;
        for (const { channel } of this.#peers.values()) {
            if (channel.isOpen) channel.publish(TOPIC_STATE, announcement);
        }
    }

    // ── Handing out ────────────────────────────────────────────────────────────────────────────

    /** Build a new state when the books changed and somebody wants one. */
    async #offer(): Promise<void> {
        const wanted = [...this.#peers.values()].some((p) => p.said.role !== 'main' && p.channel.isOpen);
        const state = readVaultState(this.#statePath);
        if (state.role === 'server') return this.#passOn(state);
        if (!wanted || !mayChangeBooks(state) || !existsSync(this.#sources.ledgerPath)) return;
        const seen = `${state.epoch} ${sharedFingerprint(this.#sources)}`;
        const settled = seen === this.#built.seen || this.#offers.length === 0;
        this.#built.seen = seen;
        // A change is taken up once it is over: two looks in a row saw the same.
        if (seen === this.#built.done || !settled) return;
        const identity = this.#options.identity();
        const { vaultId, epoch } = ensureVaultId(identity.deviceId, this.#statePath);
        if (!vaultId) return;
        const dir = join(this.#options.dir, 'outgoing', String(Date.now()));
        const snapshot = await buildSnapshot(
            dir,
            { vaultId, epoch },
            identity,
            (contentId) => this.#versionOf(contentId),
            this.#hashes,
            this.#sources,
        );
        if (!snapshot) return;
        this.#built.done = seen;
        const before = this.#offers.at(-1)?.list;
        if (before?.version === snapshot.list.version && before.epoch === epoch) {
            rmSync(dir, { recursive: true, force: true });
            return;
        }
        this.#offers = [...this.#offers.slice(-1), snapshot];
        this.#removeOldOffers();
    }

    /** A server hands out the state it received, as the main device signed it. */
    #passOn(state: VaultState): void {
        const offer = this.#offers.at(-1)?.list;
        if (state.version === 0 || (offer?.version === state.version && offer.epoch === state.epoch)) return;
        const held = heldSnapshot(this.#held, this.#sources);
        if (held?.list.version === state.version && held.list.epoch === state.epoch) this.#offers = [held];
    }

    get #held(): string {
        return join(this.#options.dir, 'held');
    }

    /** The same content keeps its number, also over a restart. */
    #versionOf(contentId: string): number {
        const state = readVaultState(this.#statePath);
        if (state.contentId === contentId && state.version > 0) return state.version;
        return writeVaultState({ ...state, version: state.version + 1, contentId }, this.#statePath).version;
    }

    #removeOldOffers(): void {
        const root = join(this.#options.dir, 'outgoing');
        const kept = new Set(this.#offers.map((o) => o.file(LIST_FILE)));
        for (const name of existsSync(root) ? readdirSync(root) : []) {
            if (!kept.has(join(root, name, LIST_FILE))) rmSync(join(root, name), { recursive: true, force: true });
        }
    }

    // ── Following ──────────────────────────────────────────────────────────────────────────────

    async #follow(): Promise<void> {
        const own = readVaultState(this.#statePath);
        const source = this.#pickSource(own);
        this.#progress.source = source && { id: source.channel.device.id, name: source.channel.device.name };
        this.#progress.offered = source?.said.version ?? null;
        const joined = own.vaultId === null && own.joinedAt ? this.#peers.get(own.joinedAt) : undefined;
        if (joined?.said.role === 'client') {
            throw new VaultError(
                'joined-client',
                `${joined.channel.device.name} is a client itself. Join the main device or a server.`,
            );
        }
        if (!source || !isNewer(source.said, own)) return;
        await this.#receive(source.channel, source.said, own);
        this.#progress.error = null;
        this.#progress.receiving = null;
        const { role } = readVaultState(this.#statePath);
        if (role === 'server') {
            await (this.#options.backup ?? backupOncePerDay)().catch((err: unknown) =>
                this.#log(`the copy was not backed up: ${messageOf(err)}`),
            );
        }
    }

    /** The connected device with the newest state of these books; the main device wins a tie. */
    #pickSource(own: VaultState): { channel: Channel; said: VaultAnnouncement } | null {
        const fits = [...this.#peers.values()].filter(({ channel, said }) => {
            if (!channel.isOpen || said.role === 'client' || said.version === 0) return false;
            // Only the main device speaks for itself. What a server passes on is checked by its signature.
            if (said.role === 'main' && said.mainId !== channel.device.id) return false;
            if (own.vaultId === null) return channel.device.id === own.joinedAt;
            return said.vaultId === own.vaultId && said.mainId === own.mainId;
        });
        const rank = (p: { said: VaultAnnouncement }): number[] => [
            p.said.epoch,
            p.said.version,
            p.said.role === 'main' ? 1 : 0,
        ];
        return fits.sort((a, b) => compare(rank(b), rank(a)))[0] ?? null;
    }

    async #receive(channel: Channel, said: VaultAnnouncement, own: VaultState): Promise<void> {
        const { version } = said;
        const incoming = this.#incoming();
        const listFile = await this.#fetch(channel, version, LIST_FILE, MAX_LIST_BYTES);
        const list = parseSnapshotList(readFileSync(listFile, 'utf-8'));
        if (own.vaultId !== null && (list.vaultId !== own.vaultId || list.mainId !== own.mainId)) {
            throw new VaultError('other-books', 'The offered state belongs to other books or another main device.');
        }
        if (list.version !== version || list.epoch !== said.epoch)
            throw new VaultError('bad-snapshot', 'The list belongs to another state.');
        assertReadable(list);

        const sources = this.#sources;
        const missing: SnapshotFile[] = [];
        for (const file of list.files) if (!(await this.#has(file, sources))) missing.push(file);
        const fetched = new Map<string, string>();
        for (const file of missing) {
            this.#progress.receiving = { files: fetched.size, of: missing.length };
            this.#writeProgress();
            fetched.set(file.path, await this.#fetchFile(channel, version, file, incoming));
        }
        if (this.#stopped) return;
        // The person may have changed the role while the files came in.
        const now = readVaultState(this.#statePath);
        if (now.role === 'main' || now.joinedAt !== own.joinedAt || now.vaultId !== own.vaultId) return;
        if (now.role === 'server') holdSnapshot(this.#held, listFile, fetched.get(LEDGER_FILE)!);
        applySnapshot(list, fetched, sources);
        writeVaultState(
            {
                ...now,
                vaultId: list.vaultId,
                mainId: list.mainId,
                epoch: list.epoch,
                ownBooks: false,
                version: list.version,
                contentId: list.contentId,
                syncedAt: new Date().toISOString(),
            },
            this.#statePath,
        );
        rmSync(incoming, { recursive: true, force: true });
        this.#log(`state ${list.version} taken over from ${channel.device.name} (${missing.length} files)`);
    }

    /** Whether this device has the file already. The ledger is always fetched: its copy here differs. */
    async #has(file: SnapshotFile, sources: BackupSources): Promise<boolean> {
        if (file.path === LEDGER_FILE) return false;
        const target = vaultTarget(file.path, sources);
        if (!existsSync(target) || statSync(target).size !== file.size) return false;
        return (await this.#hashes.of(target)).sha256 === file.sha256;
    }

    /** Fetch one file, or take it from an attempt that was interrupted. */
    async #fetchFile(channel: Channel, version: number, file: SnapshotFile, incoming: string): Promise<string> {
        const kept = join(incoming, file.sha256);
        if (existsSync(kept) && (await sha256(kept)) === file.sha256) return kept;
        const got = await this.#fetch(channel, version, file.path, file.size);
        if ((await sha256(got)) !== file.sha256) {
            rmSync(got, { force: true });
            throw new VaultError('bad-snapshot', `${file.path} arrived with another content than announced.`);
        }
        renameSync(got, kept);
        return kept;
    }

    /** Ask for a file and wait until it is stored. One at a time per connection. */
    async #fetch(channel: Channel, version: number, path: string, maxBytes: number): Promise<string> {
        const stored = new Promise<string>((resolve, reject) => {
            this.#expected.set(channel, { path, maxBytes, resolve, reject });
        });
        // Rejected before anybody waits for it when the request itself fails.
        stored.catch(() => undefined);
        const timeout = setTimeout(() => {
            const expected = this.#expected.get(channel);
            if (!expected?.tid) expected?.reject(new Error(`${path} did not arrive.`));
        }, OFFER_TIMEOUT_MS);
        try {
            await channel.request(METHOD_FETCH, { version, path });
            return await stored;
        } finally {
            clearTimeout(timeout);
            this.#expected.delete(channel);
        }
    }

    #incoming(): string {
        const dir = join(this.#options.dir, 'incoming');
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        return dir;
    }

    // ── Telling ────────────────────────────────────────────────────────────────────────────────

    #fail(err: unknown): void {
        const code = err instanceof VaultError ? err.code : 'transfer-failed';
        const message = messageOf(err);
        this.#progress.receiving = null;
        if (this.#progress.error?.message !== message) this.#log(message);
        this.#progress.error = { code, message, at: new Date().toISOString() };
    }

    /** The status of a copy, when it changed or gets old. A main device follows nobody. */
    #tell(): void {
        if (readVaultState(this.#statePath).role === 'main') return;
        const said = JSON.stringify(this.#progress);
        if (said === this.#told.said && Date.now() - this.#told.at < STATUS_FRESH_MS / 2) return;
        this.#told = { said, at: Date.now() };
        this.#writeProgress();
    }

    #writeProgress(): void {
        try {
            const progress: SyncProgress = { writtenAt: Date.now(), ...this.#progress };
            writePrivate(syncProgressPath(this.#options.dir), `${JSON.stringify(progress)}\n`);
        } catch (err) {
            this.#log(`the sync status was not written: ${messageOf(err)}`);
        }
    }

    #log(line: string): void {
        this.#options.log?.(line);
    }
}

export function syncProgressPath(dir: string): string {
    return join(dir, 'sync.json');
}

/** What the running node wrote, or null when none runs. */
export function readSyncProgress(dir: string, now: number = Date.now()): SyncProgress | null {
    try {
        const progress = JSON.parse(readFileSync(syncProgressPath(dir), 'utf-8')) as SyncProgress;
        return Math.abs(now - progress.writtenAt) <= STATUS_FRESH_MS ? progress : null;
    } catch {
        return null;
    }
}

function compare(a: readonly number[], b: readonly number[]): number {
    const i = a.findIndex((n, at) => n !== b[at]);
    return i < 0 ? 0 : a[i] - b[i];
}

/** Whether the announced state is newer than the own one. A later epoch is newer whatever its number. */
function isNewer(said: VaultAnnouncement, own: VaultState): boolean {
    return own.version === 0 || compare([said.epoch, said.version], [own.epoch, own.version]) > 0;
}

async function sha256(file: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk as Uint8Array);
    return hash.digest('hex');
}

/**
 * The books through a folder both devices see: a network share, a USB stick, or one that Syncthing or a
 * Nextcloud client keeps equal (ADR 0006, step 6). The devices need not be on at the same time.
 *
 * Each main device has a directory of its own in the folder. It leaves its state there; a copy takes the state and
 * leaves its changes. Whoever runs the folder is not trusted: everything is encrypted, everything that says
 * something is signed by the device that wrote it, and the names are keyed hashes. The first letter says what
 * a file is, which its size and time tell anyway:
 *
 *   - `d-` the door, one per reader: the key of the box, encrypted to that device;
 *   - `s-` the list of files of the current state, as the main device signed it;
 *   - `f-` a file of a state, named by its content, so an unchanged one is written once;
 *   - `c-` a change of a copy, which the main device takes out;
 *   - `a-` its answer, only when it refused the change. Any other answer is in the journal of the next state.
 *
 * A sync program brings the files in any order. A state counts when all its files are there.
 */

import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import {
    closeSync,
    existsSync,
    mkdirSync,
    openSync,
    readdirSync,
    renameSync,
    rmSync,
    statSync,
    writeSync,
} from 'node:fs';
import { join } from 'node:path';

import type { DeviceIdentity } from '@gjsify/peer';
import { bech32 } from '@scure/base';
import { z } from 'zod';

import { decryptFile, encryptToFile, fileChunks, identityToRecipient, newHybridIdentity } from '../archive/age.ts';
import { readFolderNotes, sharedFolder, writeFolderNotes, type FolderNotes } from './folder-config.ts';
import { openSigned, signText } from './signed.ts';
import { LIST_FILE, parseSnapshotList, type Snapshot, type SnapshotList } from './snapshot.ts';
import { VaultError } from './state.ts';

const DOOR_KIND = 'steuererklaerung-door-1';
const CHANGE_KIND = 'steuererklaerung-change-1';
const REFUSAL_KIND = 'steuererklaerung-refusal-1';
/** Doors, lists and answers are text, never larger than this. */
const MAX_TEXT_BYTES = 64 * 1024 * 1024;
/** A change as text: its receipt grows by a third, and the signature wraps it once more. */
const MAX_CHANGE_BYTES = 128 * 1024 * 1024;

type Box = NonNullable<FolderNotes['box']>;
type Kind = 'f' | 'c' | 'a';

const DoorSchema = z.object({ to: z.string(), vaultId: z.string(), identity: z.string(), nameKey: z.string() });
const RefusalSchema = z.object({ id: z.uuid(), to: z.string(), answer: z.string() });

/** A change that lies in the folder. `by` signed it. */
export interface LeftChange {
    name: string;
    by: string;
    text: string;
    leftAt: number;
}

/**
 * The key this device reads the folder with. It is made from the device key, so there is no second secret to
 * keep, and it is of the kind the archive uses: what lies with a storage provider may lie there for years.
 */
export async function folderKey(device: DeviceIdentity): Promise<{ identity: string; recipient: string }> {
    const der = Buffer.from(device.x25519PrivateKey.replace(/-----[^-]+-----|\s/g, ''), 'base64');
    const seed = new Uint8Array(hkdfSync('sha256', der.subarray(-32), '', 'steuererklaerung-folder-1', 32));
    const identity = bech32.encodeFromBytes('AGE-SECRET-KEY-PQ-', seed).toUpperCase();
    return { identity, recipient: await identityToRecipient(identity) };
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
/** The directory of one main device. It alone tidies up there. */
const directoryOf = (mainId: string): string => `steuererklaerung-${sha256(`folder\n${mainId}`).slice(0, 16)}`;
const doorName = (recipient: string): string => `d-${sha256(`door\n${recipient}`)}`;
const nameOf = (box: Pick<Box, 'nameKey'>, kind: Kind | 's', what: string): string =>
    `${kind}-${createHmac('sha256', Buffer.from(box.nameKey, 'base64')).update(`${kind}\n${what}`).digest('hex')}`;
const OWN_NAME = /^([dsfca])-[0-9a-f]{64}$/;

async function readText(file: string, identity: string, maxBytes: number): Promise<string> {
    if (statSync(file).size > maxBytes) throw new Error('it is too large');
    const chunks: Uint8Array[] = [];
    for await (const chunk of decryptFile(file, [identity])) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf-8');
}

/** Under another name first: a sync program must not pick up half a file. */
async function leave(dir: string, name: string, recipient: string, content: string | { file: string }): Promise<void> {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const part = join(dir, `.${name}.tmp`);
    try {
        const chunks = typeof content === 'string' ? [new TextEncoder().encode(content)] : fileChunks(content.file);
        await encryptToFile(part, chunks, { recipient });
        renameSync(part, join(dir, name));
    } finally {
        rmSync(part, { force: true });
    }
}

/** Give the connections a turn between two files: encrypting is work of this thread. */
const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Remembers what a file held until it changes, so a look every few seconds decrypts nothing twice. */
class Seen<T> {
    readonly #known = new Map<string, { stamp: string; value: T }>();

    async of(file: string, read: () => Promise<T>): Promise<T> {
        const { ino, size, mtimeMs } = statSync(file);
        const stamp = `${ino} ${size} ${mtimeMs}`;
        const known = this.#known.get(file);
        if (known?.stamp === stamp) return known.value;
        const value = await read();
        this.#known.set(file, { stamp, value });
        return value;
    }

    keep(files: ReadonlySet<string>): void {
        for (const file of this.#known.keys()) if (!files.has(file)) this.#known.delete(file);
    }
}

/** What the main device does in the folder. */
export class FolderWriter {
    readonly #changes = new Seen<LeftChange | null>();

    constructor(
        /** The directory of the device state. */
        readonly dir: string,
        readonly identity: () => DeviceIdentity,
        readonly revoked: (deviceId: string) => boolean,
    ) {}

    /** The directory of this device in the folder; null while there is no folder, or the stick is not in. */
    get #place(): string | null {
        const folder = sharedFolder(this.dir);
        return folder && existsSync(folder) ? join(folder, directoryOf(this.identity().deviceId)) : null;
    }

    /** A device said with which key it reads the folder; null when it uses none. */
    learn(deviceId: string, recipient: string | null): void {
        const notes = readFolderNotes(this.dir);
        if ((notes.readers[deviceId] ?? null) === recipient) return;
        const { [deviceId]: former, ...others } = notes.readers;
        if (former && this.#place) rmSync(join(this.#place, doorName(former)), { force: true });
        writeFolderNotes(this.dir, { ...notes, readers: recipient ? { ...others, [deviceId]: recipient } : others });
    }

    get hasReaders(): boolean {
        return this.#place !== null && Object.keys(readFolderNotes(this.dir).readers).some((id) => !this.revoked(id));
    }

    /** Whether this state, for these readers, is not there yet. */
    lacks(list: SnapshotList): boolean {
        const { left, readers } = readFolderNotes(this.dir);
        const place = this.#place;
        if (!place) return false;
        const gone = Object.keys(readers).some((id) => this.revoked(id));
        const doors = Object.values(readers).every((recipient) => existsSync(join(place, doorName(recipient))));
        return gone || !doors || left?.state !== stateName(list);
    }

    /** Leave a state in the folder: what is new of it, then its list. */
    async put(snapshot: Snapshot): Promise<void> {
        const place = this.#place;
        if (!place) return;
        const { box, readers } = await this.#open(place);
        const me = this.identity();
        for (const [to, recipient] of Object.entries(readers)) {
            const name = doorName(recipient);
            if (existsSync(join(place, name))) continue;
            const door = { to, vaultId: snapshot.list.vaultId, identity: box.identity, nameKey: box.nameKey };
            await leave(place, name, recipient, signText(DOOR_KIND, JSON.stringify(door), me));
        }
        const files = new Set<string>();
        for (const { path, sha256: content } of snapshot.list.files) {
            const name = nameOf(box, 'f', content);
            files.add(name);
            if (existsSync(join(place, name))) continue;
            await leave(place, name, box.recipient, { file: snapshot.file(path)! });
            await breathe();
        }
        const list = nameOf(box, 's', 'state');
        await leave(place, list, box.recipient, { file: snapshot.file(LIST_FILE)! });
        const notes = readFolderNotes(this.dir);
        const kept = new Set([list, ...files, ...notes.files, ...Object.values(notes.readers).map(doorName)]);
        for (const name of readdirSync(place)) {
            if (OWN_NAME.test(name) && /^[dsf]/.test(name) && !kept.has(name))
                rmSync(join(place, name), { force: true });
        }
        writeFolderNotes(this.dir, {
            ...notes,
            files: [...files],
            left: { state: stateName(snapshot.list), at: new Date().toISOString() },
        });
    }

    /** The key of the box, a new one when a device that knew it was revoked. Then everything is written anew. */
    async #open(place: string): Promise<{ box: Box; readers: Record<string, string> }> {
        const notes = readFolderNotes(this.dir);
        const readers = Object.fromEntries(Object.entries(notes.readers).filter(([id]) => !this.revoked(id)));
        const same = Object.keys(readers).length === Object.keys(notes.readers).length;
        if (notes.box && same) return { box: notes.box, readers };
        const box = { ...(await newHybridIdentity()), nameKey: randomBytes(32).toString('base64') };
        // Also the changes: their devices see the new door and leave them again.
        for (const name of existsSync(place) ? readdirSync(place) : []) {
            if (OWN_NAME.test(name)) rmSync(join(place, name), { force: true });
        }
        writeFolderNotes(this.dir, { ...notes, readers, box, files: [], left: null });
        return { box, readers };
    }

    /** The changes that lie there. One that is not whole yet, or not from a paired device, is left out. */
    async changes(log: (line: string) => void): Promise<LeftChange[]> {
        const place = this.#place;
        const { box } = readFolderNotes(this.dir);
        if (!place || !box || !existsSync(place)) return [];
        const names = readdirSync(place).filter((name) => name.startsWith('c-') && OWN_NAME.test(name));
        const found: LeftChange[] = [];
        for (const name of names) {
            const file = join(place, name);
            const change = await this.#changes.of(file, async () => {
                try {
                    const signed = await readText(file, box.identity, MAX_CHANGE_BYTES);
                    return { name, ...openSigned(CHANGE_KIND, signed), leftAt: statSync(file).mtimeMs };
                } catch (err) {
                    log(`shared folder: a change cannot be read yet: ${(err as Error).message}`);
                    return null;
                }
            });
            if (change && !this.revoked(change.by)) found.push(change);
        }
        this.#changes.keep(new Set(names.map((name) => join(place, name))));
        return found;
    }

    /** Take a change out, and say why when it was refused. */
    async done(change: LeftChange, refusal?: { id: string; answer: string }): Promise<void> {
        const place = this.#place;
        const { box } = readFolderNotes(this.dir);
        if (!place || !box) return;
        if (refusal) {
            const text = JSON.stringify({ ...refusal, to: change.by });
            const name = nameOf(box, 'a', refusal.id);
            await leave(place, name, box.recipient, signText(REFUSAL_KIND, text, this.identity()));
        }
        rmSync(join(place, change.name), { force: true });
    }

    /** Whether this device refused the change and its sender has not read that yet. */
    refused(id: string): boolean {
        const { box } = readFolderNotes(this.dir);
        return !!box && !!this.#place && existsSync(join(this.#place, nameOf(box, 'a', id)));
    }
}

/** What a state is called in the notes. */
const stateName = (list: SnapshotList): string => `${list.vaultId} ${list.epoch} ${list.version}`;

/** What a copy does in the folder. `mainId` is the main device it follows, or the one it joined. */
export class FolderReader {
    #key: Promise<{ identity: string; recipient: string }> | undefined;
    readonly #doors = new Seen<Box>();
    readonly #lists = new Seen<SnapshotList>();
    /** The changes this device left, and in which box: the main device takes them out, and a new box starts empty. */
    readonly #left = new Map<string, string>();

    constructor(
        readonly dir: string,
        readonly identity: () => DeviceIdentity,
    ) {}

    /** The key others encrypt to; null while this device uses no folder. */
    async recipient(): Promise<string | null> {
        return sharedFolder(this.dir) ? (await this.#ownKey()).recipient : null;
    }

    #ownKey(): Promise<{ identity: string; recipient: string }> {
        return (this.#key ??= folderKey(this.identity()));
    }

    #place(mainId: string): string | null {
        const folder = sharedFolder(this.dir);
        const place = folder && join(folder, directoryOf(mainId));
        return place && existsSync(place) ? place : null;
    }

    async #open(mainId: string): Promise<{ place: string; box: Box } | null> {
        const place = this.#place(mainId);
        if (!place) return null;
        const own = await this.#ownKey();
        const door = join(place, doorName(own.recipient));
        if (!existsSync(door)) return null;
        const box = await this.#doors.of(door, async () => {
            const { text, by } = openSigned(DOOR_KIND, await readText(door, own.identity, MAX_TEXT_BYTES));
            const { to, identity, nameKey } = DoorSchema.parse(JSON.parse(text));
            if (by !== mainId || to !== this.identity().deviceId) throw new Error('it is not from the main device');
            return { identity, nameKey, recipient: await identityToRecipient(identity) };
        });
        return { place, box };
    }

    /** The state that lies there, once all its files do. */
    async state(mainId: string): Promise<{ list: SnapshotList; complete: boolean } | null> {
        const open = await this.#open(mainId);
        if (!open) return null;
        const { place, box } = open;
        const file = join(place, nameOf(box, 's', 'state'));
        if (!existsSync(file)) return null;
        const list = await this.#lists.of(file, async () =>
            parseSnapshotList(await readText(file, box.identity, MAX_TEXT_BYTES)),
        );
        if (list.mainId !== mainId)
            throw new VaultError('other-books', 'The folder holds the books of another device.');
        const there = new Set(readdirSync(place));
        return { list, complete: list.files.every(({ sha256: content }) => there.has(nameOf(box, 'f', content))) };
    }

    /** Decrypt a file of the state to `dest`. {@link LIST_FILE} is its signed list. */
    async fetch(mainId: string, list: SnapshotList, path: string, dest: string, maxBytes: number): Promise<string> {
        const open = await this.#open(mainId);
        const content = list.files.find((file) => file.path === path)?.sha256;
        const name = open && (path === LIST_FILE ? nameOf(open.box, 's', 'state') : nameOf(open.box, 'f', content!));
        if (!open || !name || !existsSync(join(open.place, name))) {
            throw new VaultError('not-arrived', 'The shared folder does not hold every file yet.');
        }
        const fd = openSync(dest, 'w', 0o600);
        try {
            let size = 0;
            for await (const chunk of decryptFile(join(open.place, name), [open.box.identity])) {
                size += chunk.length;
                if (size > maxBytes) throw new VaultError('bad-snapshot', `${path} is larger than announced.`);
                for (let at = 0; at < chunk.length;) at += writeSync(fd, chunk, at, chunk.length - at);
            }
        } finally {
            closeSync(fd);
        }
        await breathe();
        return dest;
    }

    /** Leave a change for the main device. False while the folder is not there or this device has no door in it. */
    async put(mainId: string, id: string, change: string): Promise<boolean> {
        const open = await this.#open(mainId);
        if (!open) return false;
        if (this.#left.get(id) === open.box.nameKey) return true;
        const signed = signText(CHANGE_KIND, change, this.identity());
        await leave(open.place, nameOf(open.box, 'c', id), open.box.recipient, signed);
        this.#left.set(id, open.box.nameKey);
        return true;
    }

    /** Why the main device refused a change; null while it did not. */
    async refusal(mainId: string, id: string): Promise<string | null> {
        const open = await this.#open(mainId);
        const file = open && join(open.place, nameOf(open.box, 'a', id));
        if (!open || !file || !existsSync(file)) return null;
        const { text, by } = openSigned(REFUSAL_KIND, await readText(file, open.box.identity, MAX_TEXT_BYTES));
        const refusal = RefusalSchema.parse(JSON.parse(text));
        if (by !== mainId || refusal.id !== id || refusal.to !== this.identity().deviceId) return null;
        rmSync(file, { force: true });
        return refusal.answer;
    }
}

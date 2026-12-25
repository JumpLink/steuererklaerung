/**
 * The state of the books as it travels from one device to another (ADR 0006, "State transfer").
 *
 * A state is a list of files with their hashes, so the receiver fetches only what it does not have:
 *
 *   - `ledger.db`: a consistent copy (`VACUUM INTO`), without what belongs to one device;
 *   - `config/steuererklaerung.json`: the manifest;
 *   - `store/…`: the bookings, the cursors and the documents of the built-in DMS;
 *   - `invoices/…`: the downloaded invoices.
 *
 * Secrets are not part of it: they live in the keyring of each device. Files that are rewritten in
 * place are copied aside first, so a list and its files belong together. Documents and invoices never
 * change under their name and are sent from where they are.
 */

import { createHash, createPublicKey, verify } from 'node:crypto';
import {
    copyFileSync,
    createReadStream,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    statSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { deviceIdOf, signWithIdentity, type DeviceIdentity } from '@gjsify/peer';
import { SCHEMA_VERSION } from '@steuererklaerung/store';
import { z } from 'zod';

import { currentBackupSources, snapshotDatabase, type BackupSources } from '../actions/backup.ts';
import { MANIFEST_FILENAME } from '../config/manifest.ts';
import { writePrivate } from '../lib/private-file.ts';
import { VaultError } from './state.ts';

export const LIST_FILE = 'list.json';
export const LEDGER_FILE = 'ledger.db';
const MANIFEST_FILE = `config/${MANIFEST_FILENAME}`;

/** Ledger tables that belong to one device: they are not sent, and a received state keeps the own rows. */
export const DEVICE_TABLES: readonly string[] = ['assistant_approvals'];

/** The first directories of a built-in document path, as {@link stageLedger} writes it. */
export const DOCUMENTS_PREFIX = 'documents/';

const SHA256 = /^[0-9a-f]{64}$/;

const SnapshotListSchema = z.object({
    format: z.literal(1),
    vaultId: z.string().min(1),
    mainId: z.string().min(1),
    epoch: z.number().int().min(0),
    version: z.number().int().min(1),
    contentId: z.string().regex(SHA256),
    createdAt: z.string(),
    ledgerSchema: z.number().int().min(1),
    manifestVersion: z.number().int().nullable(),
    files: z.array(
        z.object({ path: z.string().min(1), size: z.number().int().min(0), sha256: z.string().regex(SHA256) }),
    ),
});
export type SnapshotList = z.infer<typeof SnapshotListSchema>;
export type SnapshotFile = SnapshotList['files'][number];

/**
 * A list as it travels: its text, signed by the main device. A server passes on what it received
 * and cannot change it, and a paired device cannot pass books of its own off as the main device's.
 */
const SignedListSchema = z.object({ list: z.string(), key: z.string(), signature: z.string() });

/** The fixed DER prefix of a raw Ed25519 public key (RFC 8410). */
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');

/** Keeps a signature of this file from being taken for one of another kind of message. */
const signedText = (list: string): Uint8Array => new TextEncoder().encode(`steuererklaerung-state-1\n${list}`);

export function signSnapshotList(list: SnapshotList, identity: DeviceIdentity): string {
    const text = JSON.stringify(list);
    return JSON.stringify({
        list: text,
        key: Buffer.from(identity.publicKey).toString('base64'),
        signature: Buffer.from(signWithIdentity(identity, signedText(text))).toString('base64'),
    });
}

/** Read a list another device sent. It must be signed by the main device it names. */
export function parseSnapshotList(json: string): SnapshotList {
    try {
        const signed = SignedListSchema.parse(JSON.parse(json));
        const list = SnapshotListSchema.parse(JSON.parse(signed.list));
        const raw = Buffer.from(signed.key, 'base64');
        // The id of a device is made from its key, so the key needs no other proof.
        if (raw.length !== 32 || deviceIdOf(raw) !== list.mainId)
            throw new Error('it is not signed by the main device');
        const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI, raw]), format: 'der', type: 'spki' });
        if (!verify(null, signedText(signed.list), key, Buffer.from(signed.signature, 'base64'))) {
            throw new Error('the signature does not fit');
        }
        return list;
    } catch (err) {
        throw new VaultError('bad-snapshot', `The received list of files is not valid: ${(err as Error).message}`);
    }
}

/**
 * Where a file of a state lives on this device. A path that climbs out, or that names something a
 * state never holds, refuses the whole state: the list comes from another machine.
 */
export function vaultTarget(path: string, sources: BackupSources): string {
    const parts = path.split('/');
    const plain = !path.includes('\\') && !path.includes('\0') && parts.every((p) => p !== '' && !p.startsWith('.'));
    if (plain && path === LEDGER_FILE) return sources.ledgerPath;
    if (plain && path === MANIFEST_FILE) return sources.manifestPath;
    if (plain && parts.length > 1 && isShared(parts.at(-1)!)) {
        if (parts[0] === 'store') return join(sources.storeDir, ...parts.slice(1));
        if (parts[0] === 'invoices') return join(dirname(sources.manifestPath), ...parts);
    }
    throw new VaultError('bad-snapshot', `The received state names a file that does not belong in it: ${path}`);
}

/** Databases travel only as {@link LEDGER_FILE}; hidden and half-written files not at all. */
function isShared(name: string): boolean {
    return !name.startsWith('.') && !name.endsWith('.tmp') && !/\.db(-\w+)?$/.test(name);
}

function filesBelow(dir: string, skip?: string): string[] {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name.startsWith('.') || path === skip ? [] : filesBelow(path, skip);
        return entry.isFile() && isShared(entry.name) ? [path] : [];
    });
}

/** Every shared file of this device but the ledger: its path in a state, and where it is. */
export function sharedFiles(sources: BackupSources): Map<string, string> {
    const files = new Map<string, string>();
    if (existsSync(sources.manifestPath)) files.set(MANIFEST_FILE, sources.manifestPath);
    const invoices = join(dirname(sources.manifestPath), 'invoices');
    for (const [root, dir] of [
        ['store', sources.storeDir],
        ['invoices', invoices],
    ]) {
        for (const file of filesBelow(dir)) files.set(`${root}/${relative(dir, file).split(sep).join('/')}`, file);
    }
    return files;
}

/**
 * Changes whenever a shared file may have changed. Asked every few seconds, so it looks at no
 * document: there can be thousands, and every change to one changes its row in the ledger too.
 */
export function sharedFingerprint(sources: BackupSources): string {
    const hash = createHash('sha256');
    const files = [
        sources.ledgerPath,
        `${sources.ledgerPath}-wal`,
        sources.manifestPath,
        ...filesBelow(sources.storeDir, join(sources.storeDir, 'documents')),
        ...filesBelow(join(dirname(sources.manifestPath), 'invoices')),
    ];
    for (const file of files) {
        try {
            const { size, mtimeMs } = statSync(file);
            // An empty -wal comes and goes with every reader.
            if (size > 0) hash.update(`${file}\0${size}\0${mtimeMs}\n`);
        } catch {
            // Gone since it was listed, or never there: not part of the state.
        }
    }
    return hash.digest('hex');
}

async function sha256Of(file: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk as Uint8Array);
    return hash.digest('hex');
}

/** Hashes of files, computed again only when size or time changed. */
export class HashCache {
    readonly #known = new Map<string, { size: number; mtimeMs: number; sha256: string }>();

    async of(file: string): Promise<{ size: number; sha256: string }> {
        const { size, mtimeMs } = statSync(file);
        const known = this.#known.get(file);
        if (known?.size === size && known.mtimeMs === mtimeMs) return known;
        const entry = { size, mtimeMs, sha256: await sha256Of(file) };
        this.#known.set(file, entry);
        return entry;
    }
}

/** Where a row of `documents` says its file is. */
export interface DocumentPath {
    id: string;
    entity_id: string;
    file_path: string;
}

/** Copy the ledger, without the rows of this device and with document paths any device can use. */
function stageLedger(sources: BackupSources, dest: string): void {
    snapshotDatabase(sources.ledgerPath, dest);
    const db = new DatabaseSync(dest);
    try {
        const tables = tableNames(db);
        for (const table of DEVICE_TABLES) if (tables.includes(table)) db.exec(`DELETE FROM ${quoted(table)}`);
        if (tables.includes('documents')) {
            const prefix = `${join(sources.storeDir, 'documents')}${sep}`;
            const update = db.prepare('UPDATE documents SET file_path = ? WHERE id = ? AND entity_id = ?');
            const rows = db
                .prepare('SELECT id, entity_id, file_path FROM documents')
                .all() as unknown as DocumentPath[];
            for (const { id, entity_id, file_path } of rows) {
                if (!file_path.startsWith(prefix)) continue;
                update.run(DOCUMENTS_PREFIX + file_path.slice(prefix.length).split(sep).join('/'), id, entity_id);
            }
        }
        db.exec('VACUUM');
    } finally {
        db.close();
    }
}

export function tableNames(db: DatabaseSync, schema = 'main'): string[] {
    const rows = db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table'`).all();
    return (rows as { name: string }[]).map((r) => r.name).filter((name) => !name.startsWith('sqlite_'));
}

export function quoted(name: string): string {
    return `"${name.replaceAll('"', '""')}"`;
}

function manifestVersion(file: string): number | null {
    const version = (JSON.parse(readFileSync(file, 'utf-8')) as { version?: unknown }).version;
    return typeof version === 'number' ? version : null;
}

/** What a state is called; the content decides whether it is a new one. */
export interface SnapshotLabel {
    vaultId: string;
    epoch: number;
}

/** A finished state in its own directory, ready to be sent. */
export interface Snapshot {
    list: SnapshotList;
    /** Where a file of the state is read from; undefined for a path the state does not hold. */
    file(path: string): string | undefined;
}

/** Files that keep their content under their name are not copied aside. */
const inPlace = (path: string): boolean => path.startsWith('store/documents/') || path.startsWith('invoices/');

/**
 * Build the current state below `dir`. `version` gets the hash of the content and answers with the
 * number of the state, so the same content keeps its number.
 *
 * Returns null when the books changed while they were read; the caller tries again later.
 */
export async function buildSnapshot(
    dir: string,
    label: SnapshotLabel,
    identity: DeviceIdentity,
    version: (contentId: string) => number,
    hashes: HashCache,
    sources: BackupSources = currentBackupSources(),
): Promise<Snapshot | null> {
    const before = sharedFingerprint(sources);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const from = new Map<string, string>();
    if (existsSync(sources.ledgerPath)) {
        from.set(LEDGER_FILE, join(dir, LEDGER_FILE));
        stageLedger(sources, join(dir, LEDGER_FILE));
    }
    for (const [path, live] of sharedFiles(sources)) {
        if (inPlace(path)) {
            from.set(path, live);
            continue;
        }
        const copy = join(dir, ...path.split('/'));
        mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
        copyFileSync(live, copy);
        from.set(path, copy);
    }
    if (sharedFingerprint(sources) !== before) return null;

    const files: SnapshotFile[] = [];
    for (const path of [...from.keys()].sort()) {
        const { size, sha256 } = await hashes.of(from.get(path)!);
        files.push({ path, size, sha256 });
    }
    const contentId = createHash('sha256').update(JSON.stringify(files)).digest('hex');
    const manifest = from.get(MANIFEST_FILE);
    const list: SnapshotList = {
        format: 1,
        ...label,
        mainId: identity.deviceId,
        version: version(contentId),
        contentId,
        createdAt: new Date().toISOString(),
        ledgerSchema: SCHEMA_VERSION,
        manifestVersion: manifest ? manifestVersion(manifest) : null,
        files,
    };
    writePrivate(join(dir, LIST_FILE), signSnapshotList(list, identity));
    from.set(LIST_FILE, join(dir, LIST_FILE));
    return { list, file: (path) => from.get(path) };
}

/** Keep a received state the way it arrived, so a server passes on exactly what the main device signed. */
export function holdSnapshot(dir: string, listFile: string, ledger: string): void {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    copyFileSync(ledger, join(dir, LEDGER_FILE));
    renameSync(listFile, join(dir, LIST_FILE));
}

/** The state {@link holdSnapshot} kept, or null when there is none. Everything but the ledger is in place. */
export function heldSnapshot(dir: string, sources: BackupSources): Snapshot | null {
    const listFile = join(dir, LIST_FILE);
    if (!existsSync(listFile)) return null;
    const list = parseSnapshotList(readFileSync(listFile, 'utf-8'));
    const paths = new Set(list.files.map((f) => f.path));
    return {
        list,
        file: (path) => {
            if (path === LIST_FILE) return listFile;
            if (path === LEDGER_FILE) return join(dir, LEDGER_FILE);
            return paths.has(path) ? vaultTarget(path, sources) : undefined;
        },
    };
}

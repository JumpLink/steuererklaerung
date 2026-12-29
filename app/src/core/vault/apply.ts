/**
 * Taking a received state over (ADR 0006, "State transfer").
 *
 * The order makes an interrupted run harmless: files that only add something come first, then the
 * ledger in ONE transaction, then the files that replace something. The version is recorded last by
 * the caller, so a crash in between means the same state is taken over once more.
 *
 * The ledger file itself is never replaced. The app, the CLI and the MCP server may have it open,
 * and a swapped file would leave them reading (and writing) the old one. Its tables are emptied and
 * filled inside a transaction, which every open connection sees at once.
 */

import { chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

import { migrate, openLedger, SCHEMA_VERSION, withStoreWrites, type LedgerDatabase } from '@steuererklaerung/store';

import type { BackupSources } from '../actions/backup.ts';
import { MANIFEST_VERSION } from '../config/schema/manifest.ts';
import { syncFile } from '../lib/whole-file.ts';
import {
    DEVICE_TABLES,
    DOCUMENTS_PREFIX,
    LEDGER_FILE,
    quoted,
    sharedFiles,
    tableNames,
    vaultTarget,
    type DocumentPath,
    type SnapshotList,
} from './snapshot.ts';
import { VaultError } from './state.ts';

/** Refuse a state this app version cannot read, before anything is fetched or written. */
export function assertReadable(list: SnapshotList): void {
    if (list.ledgerSchema > SCHEMA_VERSION || (list.manifestVersion ?? 0) > MANIFEST_VERSION) {
        throw new VaultError(
            'newer-app',
            'The main device runs a newer version of the app. Update the app on this device first.',
        );
    }
    // Taking over nothing would only remove what is here.
    if (!list.files.some((f) => f.path === LEDGER_FILE)) {
        throw new VaultError('bad-snapshot', 'The received state holds no books.');
    }
    for (const { path } of list.files) if (path !== LEDGER_FILE) vaultTargetIsPlain(path);
}

/** Only the check of {@link vaultTarget}: any sources will do. */
function vaultTargetIsPlain(path: string): void {
    vaultTarget(path, { manifestPath: '/m', storeDir: '/s', ledgerPath: '/l' });
}

const columns = (db: LedgerDatabase, schema: string, table: string): string[] =>
    (db.prepare(`PRAGMA ${schema}.table_info(${quoted(table)})`).all() as { name: string }[]).map((c) => c.name);

/** Bring the received ledger to the schema of this app and point its documents at this device. */
function prepareLedger(file: string, sources: BackupSources): void {
    const db = openLedger(file);
    try {
        migrate(db);
        const rows = db.prepare('SELECT id, entity_id, file_path FROM documents').all() as unknown as DocumentPath[];
        const update = db.prepare('UPDATE documents SET file_path = ? WHERE id = ? AND entity_id = ?');
        for (const { id, entity_id, file_path } of rows) {
            // Any other path names a file of the main device, or one this device must not touch for it.
            const here = file_path.startsWith(DOCUMENTS_PREFIX) ? vaultTarget(`store/${file_path}`, sources) : '';
            update.run(here, id, entity_id);
        }
        db.exec('PRAGMA journal_mode = DELETE;');
    } finally {
        db.close();
    }
}

/** Replace the rows of the ledger by those of `file`, in one transaction. */
function takeOverLedger(file: string, ledgerPath: string): void {
    const db = openLedger(ledgerPath);
    try {
        migrate(db);
        // Off for the copy, because the tables come one by one; checked as a whole before the commit.
        db.exec('PRAGMA foreign_keys = OFF;');
        db.prepare('ATTACH ? AS received').run(file);
        const own = new Set(tableNames(db));
        const tables = tableNames(db, 'received').filter((t) => !DEVICE_TABLES.includes(t));
        const unknown = tables.filter((t) => !own.has(t));
        if (unknown.length > 0) {
            throw new VaultError('bad-snapshot', `The received ledger has unknown tables: ${unknown.join(', ')}`);
        }
        db.exec('BEGIN IMMEDIATE');
        try {
            for (const table of own) if (!DEVICE_TABLES.includes(table)) db.exec(`DELETE FROM main.${quoted(table)}`);
            for (const table of tables) {
                // By name: a migrated ledger has its columns in another order than a new one.
                const names = columns(db, 'received', table).map(quoted).join(', ');
                db.exec(`INSERT INTO main.${quoted(table)} (${names}) SELECT ${names} FROM received.${quoted(table)}`);
            }
            // The counters of the AUTOINCREMENT tables: a number must not be given twice.
            db.exec('DELETE FROM main.sqlite_sequence');
            db.exec('INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM received.sqlite_sequence');
            const broken = db.prepare('PRAGMA main.foreign_key_check').all() as { table: string }[];
            const brokenIn = [...new Set(broken.map((row) => row.table))];
            if (brokenIn.length > 0) {
                throw new VaultError('bad-snapshot', `The received ledger is incomplete: ${brokenIn.join(', ')}`);
            }
            db.exec('COMMIT');
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        }
        db.exec('DETACH received');
    } finally {
        db.close();
    }
}

function putFile(from: string, target: string): void {
    mkdirSync(dirname(target), { recursive: true });
    const part = `${target}.${process.pid}.tmp`;
    copyFileSync(from, part);
    chmodSync(part, 0o600);
    syncFile(part);
    renameSync(part, target);
}

/**
 * Take over a received state. `fetched` holds the files that differ from what is here; every other
 * file of the list is already in place. A shared file the state does not hold is removed: this
 * device follows the main device, and it was backed up when it joined.
 */
export function applySnapshot(list: SnapshotList, fetched: ReadonlyMap<string, string>, sources: BackupSources): void {
    assertReadable(list);
    const ledger = fetched.get(LEDGER_FILE);
    const files = [...fetched].filter(([path]) => path !== LEDGER_FILE);
    const adds = ([path]: [string, string]): boolean => /^(store\/documents|invoices)\//.test(path);
    withStoreWrites(() => {
        for (const [path, from] of files.filter(adds)) putFile(from, vaultTarget(path, sources));
        if (ledger) {
            prepareLedger(ledger, sources);
            takeOverLedger(ledger, sources.ledgerPath);
        }
        for (const [path, from] of files.filter((f) => !adds(f))) putFile(from, vaultTarget(path, sources));
        const listed = new Set(list.files.map((f) => f.path));
        for (const [path, file] of sharedFiles(sources)) {
            if (!listed.has(path) && existsSync(file)) rmSync(file);
        }
    });
}

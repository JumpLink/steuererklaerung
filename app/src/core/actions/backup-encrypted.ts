/**
 * The encrypted form of a backup (ADR 0007): one file `<timestamp>.steuer-backup.tar.age`, the
 * ordinary backup folder as a tar stream through age, for the archive key's recipient.
 *
 * The folder is still written first, under its `.partial` name inside the 0700 backup folder:
 * SQLite's `VACUUM INTO` needs a file to write to. It is tarred into age's stream file by file and
 * removed once the encrypted file is complete — so a plain copy exists for the length of a backup
 * and not afterwards. A lost device or a copied backup folder holds only `.tar.age` files.
 *
 * With a recipient configured EVERY path goes through {@link runConfiguredBackup}; without one the
 * folder form is unchanged.
 */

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
import { dirname, join, resolve } from 'node:path';

import { decryptFile, encryptToFile } from '../archive/age.ts';
import { fileSource, readTar, TarError, tarChunks, type TarSource } from '../archive/tar.ts';
import { getManifestPath } from '../config/manifest.ts';
import { loadUserSettings, updateUserSettings } from '../config/user-settings.ts';
import { syncFile } from '../lib/whole-file.ts';
import {
    acquireBackupLock,
    BackupError,
    backupLockPath,
    configuredBackupRoot,
    ENCRYPTED_BACKUP_SUFFIX,
    pruneBackups,
    runConfiguredFolderBackup,
    writeBackup,
    type BackupResult,
    type CreateBackupOptions,
} from './backup.ts';

const PARTIAL = '.partial';

/** Every directory and file under `dir`, relative, parents before children, in a stable order. */
function* treeSources(dir: string, rel = ''): Generator<TarSource> {
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true }).sort((a, b) =>
        a.name < b.name ? -1 : 1,
    )) {
        const name = rel ? `${rel}/${entry.name}` : entry.name;
        const full = join(dir, name);
        if (entry.isDirectory()) {
            yield { type: 'dir', name, mtime: statSync(full).mtimeMs / 1000 };
            yield* treeSources(dir, name);
        } else if (entry.isFile()) {
            yield fileSource(name, full, statSync(full).mtimeMs / 1000);
        }
    }
}

/** Write one encrypted backup file for `recipient`, then apply retention — under the backup lock. */
export async function createEncryptedBackup(opts: CreateBackupOptions & { recipient: string }): Promise<BackupResult> {
    const release = acquireBackupLock(opts.lockPath ?? backupLockPath(), opts.reason ?? 'manual');
    let work: string | undefined;
    let part: string | undefined;
    try {
        const staged = writeBackup({ ...opts, stage: true });
        work = staged.path;
        const final = work.slice(0, -PARTIAL.length) + ENCRYPTED_BACKUP_SUFFIX;
        part = final + PARTIAL;
        await encryptToFile(part, tarChunks(treeSources(work)), { recipient: opts.recipient });
        syncFile(part);
        renameSync(part, final);
        rmSync(work, { recursive: true, force: true });
        const removed = opts.keep ? pruneBackups(resolve(opts.root), opts.keep) : [];
        return { path: final, meta: staged.meta, removed, encrypted: true };
    } catch (err) {
        if (part) rmSync(part, { force: true });
        if (work) rmSync(work, { recursive: true, force: true });
        throw err;
    } finally {
        release();
    }
}

/**
 * "Back up now" for every caller (CLI, desktop child, assistant gate, migration child): encrypted
 * when an archive key is set up, the plain folder otherwise. `encrypt: true` without a key fails.
 */
export async function runConfiguredBackup(
    opts: { reason?: string; now?: Date; root?: string; keep?: number; encrypt?: boolean } = {},
): Promise<BackupResult> {
    const settings = loadUserSettings();
    const recipient = settings.backup.recipient;
    if (!recipient) {
        if (opts.encrypt) {
            throw new BackupError('Verschlüsseln braucht einen Archivschlüssel — erst `init_archive_key`.', {
                code: 'backup-no-recipient',
            });
        }
        return runConfiguredFolderBackup(opts);
    }
    const result = await createEncryptedBackup({
        root: opts.root ?? configuredBackupRoot(settings),
        keep: opts.keep ?? settings.backup.keep,
        now: opts.now,
        reason: opts.reason,
        recipient,
    });
    updateUserSettings((s) => {
        s.backup.lastAt = result.meta.createdAt;
        s.backup.lastPath = result.path;
    });
    return result;
}

export interface RestoreResult {
    dataDir: string;
    files: number;
}

/** Where a tar entry goes below `dataDir`, or null for the description. Refuses paths that climb out. */
function restoreTarget(dataDir: string, path: string): string | null {
    const parts = path.split('/').filter((p) => p !== '' && p !== '.');
    if (path.startsWith('/') || parts.some((p) => p === '..')) {
        throw new BackupError(`Die Sicherung enthält einen unzulässigen Pfad: ${path}`, {
            code: 'backup-bad-path',
            params: { path },
        });
    }
    if (parts.length === 0 || (parts.length === 1 && parts[0] === 'backup.json')) return null;
    // `config/<file>` is the manifest directory itself.
    return join(dataDir, ...(parts[0] === 'config' ? parts.slice(1) : parts));
}

/**
 * Unpack an encrypted backup into an EMPTY directory. Current data is neither moved nor touched:
 * a directory with anything in it is refused before the file is even opened.
 */
export async function restoreEncryptedBackup(opts: {
    file: string;
    identities: string[];
    passphrase?: string;
    dataDir?: string;
}): Promise<RestoreResult> {
    const dataDir = resolve(opts.dataDir ?? dirname(getManifestPath()));
    if (existsSync(dataDir) && readdirSync(dataDir).length > 0) {
        throw new BackupError(`${dataDir} ist nicht leer — eine Wiederherstellung überschreibt nichts.`, {
            code: 'backup-restore-not-empty',
            params: { dataDir },
        });
    }
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    let files = 0;
    try {
        let current: number | null = null;
        for await (const ev of readTar(decryptFile(opts.file, opts.identities, opts.passphrase))) {
            if ('header' in ev) {
                if (current !== null) closeSync(current);
                current = null;
                const target = restoreTarget(dataDir, ev.header.path);
                if (!target) continue;
                if (ev.header.type === 'dir') {
                    mkdirSync(target, { recursive: true, mode: 0o700 });
                } else {
                    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
                    current = openSync(target, 'w', 0o600);
                    files++;
                }
            } else if ('data' in ev && current !== null) {
                let at = 0;
                while (at < ev.data.length) at += writeSync(current, ev.data, at, ev.data.length - at);
            }
        }
        if (current !== null) closeSync(current);
    } catch (err) {
        for (const name of readdirSync(dataDir)) rmSync(join(dataDir, name), { recursive: true, force: true });
        if (err instanceof BackupError) throw err;
        const why = err instanceof Error ? err.message : String(err);
        const wrong = err instanceof TarError ? 'beschädigt' : 'nicht mit diesem Schlüssel lesbar oder beschädigt';
        throw new BackupError(`Die Sicherung ist ${wrong}: ${why}`, { code: 'backup-restore-failed', params: { why } });
    }
    return { dataDir, files };
}

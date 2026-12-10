/**
 * Encrypted backups (ADR 0007): the tar writer against the system `tar`, the app's file against the
 * stock `age` tool, the key and identity file, restore, retention. Temp directories and a fake
 * secret store only — never the real data or the real keyring.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
    createBackup,
    ENCRYPTED_BACKUP_SUFFIX,
    listBackups,
    type BackupSources,
} from '../../../src/core/actions/backup.ts';
import {
    createEncryptedBackup,
    restoreEncryptedBackup,
    runConfiguredBackup,
} from '../../../src/core/actions/backup-encrypted.ts';
import { decryptFile, newHybridIdentity } from '../../../src/core/archive/age.ts';
import {
    initArchiveKey,
    loadIdentities,
    parseIdentities,
    readIdentityFile,
    recipientFingerprint,
    rotateArchiveKey,
} from '../../../src/core/archive/key.ts';
import { generatePassphrase, weakPassphraseReason } from '../../../src/core/archive/passphrase.ts';
import { bytesSource, readTar, tarChunks, type TarSource } from '../../../src/core/archive/tar.ts';
import { loadUserSettings, updateUserSettings } from '../../../src/core/config/user-settings.ts';
import type { SecretRef, SecretStore } from '../../../src/core/secrets/store.ts';

function hasTool(name: string): boolean {
    try {
        execFileSync(name, ['--version'], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
}

function fakeSecrets(): SecretStore & { map: Map<string, string> } {
    const map = new Map<string, string>();
    const key = (r: SecretRef) => `${r.service}|${r.attribute}|${r.id}`;
    return {
        map,
        kind: 'secret-tool',
        description: 'fake',
        get: (r) => map.get(key(r)),
        set: (r, s) => {
            map.set(key(r), s);
            return true;
        },
        delete: (r) => {
            map.delete(key(r));
        },
    };
}

async function collect(it: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    for await (const p of it) parts.push(p);
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

function concat(chunks: Iterable<Uint8Array>): Uint8Array {
    const parts = [...chunks];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
        out.set(p, at);
        at += p.length;
    }
    return out;
}

async function* chunked(data: Uint8Array, size = 1000): AsyncGenerator<Uint8Array> {
    for (let i = 0; i < data.length; i += size) yield data.subarray(i, i + size);
}

export default async () => {
    await describe('encrypted backup', async () => {
        let dir = '';
        let sources: BackupSources;
        let root = '';

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'backup-enc-test-'));
            const ws = join(dir, 'ws');
            const store = join(ws, 'transactions-data');
            mkdirSync(join(ws, 'invoices', 'qonto'), { recursive: true });
            mkdirSync(store, { recursive: true });
            writeFileSync(join(ws, 'steuererklaerung.json'), '{"version":1,"entities":[]}');
            writeFileSync(join(ws, 'invoices', 'qonto', 'r1.pdf'), '%PDF-1.4');
            writeFileSync(join(store, 'qonto_muster.ndjson'), '{"id":"t1"}\n');
            const db = new DatabaseSync(join(store, 'ledger.db'));
            db.exec('PRAGMA journal_mode = WAL; CREATE TABLE t(x INTEGER); INSERT INTO t VALUES (1),(2),(3);');
            db.close();
            sources = {
                manifestPath: join(ws, 'steuererklaerung.json'),
                storeDir: store,
                ledgerPath: join(store, 'ledger.db'),
            };
            root = join(dir, 'backups');
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'xdg-config'));
            vi.stubEnv('XDG_DATA_HOME', join(dir, 'xdg-data'));
        });
        afterEach(() => {
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('the tar writer round-trips through the system tar and our reader', async () => {
            const long = `${'d'.repeat(90)}/${'e'.repeat(90)}/${'f'.repeat(60)}.txt`;
            const big = new Uint8Array(200_000).map((_v, i) => i % 251);
            const list: TarSource[] = [
                { type: 'dir', name: 'a', mtime: 1_700_000_000 },
                bytesSource('a/hello.txt', new TextEncoder().encode('hallo\n'), 1_700_000_000),
                bytesSource('a/größe ü.txt', new TextEncoder().encode('umlaut'), 1_700_000_000),
                bytesSource(long, new TextEncoder().encode('long'), 1_700_000_000),
                bytesSource('a/big.bin', big, 1_700_000_000),
                bytesSource('empty', new Uint8Array(0), 1_700_000_000),
            ];
            const tarBytes = concat(tarChunks(list));
            expect(tarBytes.length % 512).toBe(0);

            const archive = join(dir, 'x.tar');
            writeFileSync(archive, tarBytes);
            const out = join(dir, 'out');
            mkdirSync(out);
            execFileSync('/usr/bin/tar', ['-xf', archive, '-C', out]);
            expect(readFileSync(join(out, 'a', 'hello.txt'), 'utf-8')).toBe('hallo\n');
            expect(readFileSync(join(out, 'a', 'größe ü.txt'), 'utf-8')).toBe('umlaut');
            expect(readFileSync(join(out, long), 'utf-8')).toBe('long');
            expect(new Uint8Array(readFileSync(join(out, 'a', 'big.bin'))).length).toBe(big.length);
            expect(readFileSync(join(out, 'empty')).length).toBe(0);

            const seen: string[] = [];
            let bytes = 0;
            for await (const ev of readTar(chunked(tarBytes, 777))) {
                if ('header' in ev) seen.push(ev.header.path);
                else if ('data' in ev) bytes += ev.data.length;
            }
            expect(seen.includes(long)).toBe(true);
            expect(seen.includes('a/größe ü.txt')).toBe(true);
            expect(bytes).toBe(big.length + 6 + 6 + 4);
        });

        await it('the tar reader refuses a truncated archive', async () => {
            const tarBytes = concat(tarChunks([bytesSource('f', new Uint8Array(5000), 1)]));
            let failed = false;
            try {
                for await (const _ev of readTar(chunked(tarBytes.subarray(0, 3000)))) void _ev;
            } catch {
                failed = true;
            }
            expect(failed).toBe(true);
        });

        await it('passphrases: generated ones pass, weak ones are refused', async () => {
            const p = generatePassphrase();
            expect(p.split(' ').length).toBe(6);
            expect(weakPassphraseReason(p)).toBe(null);
            expect(weakPassphraseReason('short')).not.toBe(null);
            expect(weakPassphraseReason('aaaaaaaaaaaaaaaa')).not.toBe(null);
            expect(weakPassphraseReason('1234567890123')).not.toBe(null);
            expect(weakPassphraseReason('abcdefghijklmnop')).not.toBe(null);
            expect(weakPassphraseReason('qwertzuiopasdf')).not.toBe(null);
            expect(weakPassphraseReason('password1234')).not.toBe(null);
            expect(weakPassphraseReason('correct horse battery staple')).toBe(null);
        });

        await it(
            'key init: recipient in the settings, passphrase identity file round trip, rotate keeps old',
            async () => {
                const secrets = fakeSecrets();
                const pass = generatePassphrase();
                let weak = false;
                try {
                    await initArchiveKey({ root, passphrase: 'password1234', secrets });
                } catch {
                    weak = true;
                }
                expect(weak).toBe(true);
                expect(loadUserSettings().backup.recipient).toBeUndefined();

                const first = await initArchiveKey({ root, passphrase: pass, keyring: true, secrets });
                expect(first.recipient.startsWith('age1pq1')).toBe(true);
                expect(first.identity.startsWith('AGE-SECRET-KEY-PQ-1')).toBe(true);
                expect(first.identity.length).toBe(77);
                expect(loadUserSettings().backup.recipient).toBe(first.recipient);
                expect(first.fingerprint).toBe(recipientFingerprint(first.recipient));
                expect(first.keyring).toBe(true);
                expect((await readIdentityFile(first.identityFile, pass))[0]).toBe(first.identity);

                let wrong = false;
                try {
                    await readIdentityFile(first.identityFile, 'not the right passphrase at all');
                } catch {
                    wrong = true;
                }
                expect(wrong).toBe(true);

                const second = await rotateArchiveKey({ root, passphrase: pass, secrets });
                expect(second.recipient).not.toBe(first.recipient);
                expect(loadUserSettings().backup.recipient).toBe(second.recipient);
                const all = await readIdentityFile(second.identityFile, pass);
                expect(all[0]).toBe(second.identity);
                expect(all.includes(first.identity)).toBe(true);
                expect(parseIdentities(secrets.map.values().next().value as string).length).toBe(2);
            },
            { timeout: 60_000 },
        );

        await it('an encrypted backup holds only a .tar.age file, and stock age + tar open it', async () => {
            const { identity, recipient } = await newHybridIdentity();
            const r = await createEncryptedBackup({
                root,
                sources,
                recipient,
                now: new Date('2026-12-10T10:00:00Z'),
            });
            expect(r.encrypted).toBe(true);
            expect(r.path.endsWith(ENCRYPTED_BACKUP_SUFFIX)).toBe(true);
            expect(readdirSync(root)).toStrictEqual(['2026-12-10T10-00-00-000Z.steuer-backup.tar.age']);
            expect(readFileSync(r.path).includes(Buffer.from('steuererklaerung.json'))).toBe(false);

            if (!hasTool('age')) {
                console.log('SKIPPED: stock `age` is not installed — the interoperability check did not run.');
                return;
            }
            const idFile = join(dir, 'id.txt');
            writeFileSync(idFile, `${identity}\n`, { mode: 0o600 });
            const tarBytes = execFileSync('age', ['-d', '-i', idFile, r.path], { maxBuffer: 1 << 28 });
            const out = join(dir, 'stock');
            mkdirSync(out);
            execFileSync('/usr/bin/tar', ['-x', '-C', out], { input: tarBytes });
            expect(readFileSync(join(out, 'config', 'steuererklaerung.json'), 'utf-8')).toContain('"version":1');
            expect(existsSync(join(out, 'backup.json'))).toBe(true);
            expect(readFileSync(join(out, 'invoices', 'qonto', 'r1.pdf'), 'utf-8')).toBe('%PDF-1.4');
            const db = new DatabaseSync(join(out, 'transactions-data', 'ledger.db'), { readOnly: true });
            expect((db.prepare('SELECT count(*) AS n FROM t').get() as { n: number }).n).toBe(3);
            db.close();
        });

        await it('restore: into an empty dir it unpacks; into a non-empty dir it refuses and changes nothing', async () => {
            const { identity, recipient } = await newHybridIdentity();
            const r = await createEncryptedBackup({ root, sources, recipient });

            const empty = join(dir, 'restored');
            const res = await restoreEncryptedBackup({ file: r.path, identities: [identity], dataDir: empty });
            expect(res.files > 0).toBe(true);
            expect(readFileSync(join(empty, 'steuererklaerung.json'), 'utf-8')).toContain('"version":1');
            expect(readFileSync(join(empty, 'invoices', 'qonto', 'r1.pdf'), 'utf-8')).toBe('%PDF-1.4');
            const db = new DatabaseSync(join(empty, 'transactions-data', 'ledger.db'), { readOnly: true });
            expect((db.prepare('SELECT count(*) AS n FROM t').get() as { n: number }).n).toBe(3);
            db.close();

            const full = join(dir, 'full');
            mkdirSync(full);
            writeFileSync(join(full, 'mine.txt'), 'keep');
            let refused = false;
            try {
                await restoreEncryptedBackup({ file: r.path, identities: [identity], dataDir: full });
            } catch {
                refused = true;
            }
            expect(refused).toBe(true);
            expect(readdirSync(full)).toStrictEqual(['mine.txt']);
            expect(readFileSync(join(full, 'mine.txt'), 'utf-8')).toBe('keep');

            // A wrong key leaves the target empty again.
            const other = await newHybridIdentity();
            const target = join(dir, 'wrongkey');
            let failed = false;
            try {
                await restoreEncryptedBackup({ file: r.path, identities: [other.identity], dataDir: target });
            } catch {
                failed = true;
            }
            expect(failed).toBe(true);
            expect(readdirSync(target).length).toBe(0);
        });

        await it(
            'restore with the passphrase identity file and the keyring',
            async () => {
                const secrets = fakeSecrets();
                const pass = generatePassphrase();
                const key = await initArchiveKey({ root, passphrase: pass, keyring: true, secrets });
                const r = await createEncryptedBackup({ root, sources, recipient: key.recipient });
                const viaFile = await loadIdentities({ identityFile: key.identityFile, passphrase: pass });
                const viaKeyring = await loadIdentities({ keyring: true, secrets });
                for (const [i, ids] of [viaFile, viaKeyring].entries()) {
                    const res = await restoreEncryptedBackup({
                        file: r.path,
                        identities: ids,
                        dataDir: join(dir, `r${i}`),
                    });
                    expect(res.files > 0).toBe(true);
                }
                const plain = await collect(decryptFile(r.path, viaFile));
                expect(plain.length > 1024).toBe(true);
            },
            { timeout: 60_000 },
        );

        await it('runConfiguredBackup: no recipient keeps the folder; --encrypt without one fails; with one it writes a file', async () => {
            vi.stubEnv('STEUER_WORKSPACE', sources.manifestPath);
            vi.stubEnv('TRANSACTIONS_DATA_DIR', sources.storeDir);
            vi.stubEnv('LEDGER_DB_PATH', sources.ledgerPath);
            updateUserSettings((s) => {
                s.backup.dir = root;
            });

            const folder = await runConfiguredBackup({ now: new Date('2026-12-01T00:00:00Z') });
            expect(folder.encrypted).toBeUndefined();
            expect(existsSync(join(folder.path, 'backup.json'))).toBe(true);

            let failed = false;
            try {
                await runConfiguredBackup({ encrypt: true });
            } catch {
                failed = true;
            }
            expect(failed).toBe(true);
            expect(readdirSync(root).length).toBe(1);

            const { recipient } = await newHybridIdentity();
            updateUserSettings((s) => {
                s.backup.recipient = recipient;
            });
            const enc = await runConfiguredBackup({
                now: new Date('2026-12-02T00:00:00Z'),
                reason: 'assistant-session',
            });
            expect(enc.encrypted).toBe(true);
            expect(enc.path.endsWith(ENCRYPTED_BACKUP_SUFFIX)).toBe(true);
            expect(loadUserSettings().backup.lastPath).toBe(enc.path);
            // No plain folder is left behind by the encrypted run.
            expect(readdirSync(root).filter((n) => n.endsWith('.partial')).length).toBe(0);
        });

        await it('retention counts folders and .tar.age files together', async () => {
            const { recipient } = await newHybridIdentity();
            createBackup({ root, sources, now: new Date('2026-12-01T00:00:00Z') });
            await createEncryptedBackup({ root, sources, recipient, now: new Date('2026-12-02T00:00:00Z') });
            createBackup({ root, sources, now: new Date('2026-12-03T00:00:00Z') });
            expect(listBackups(root).length).toBe(3);
            const r = await createEncryptedBackup({
                root,
                sources,
                recipient,
                now: new Date('2026-12-04T00:00:00Z'),
                keep: 2,
            });
            expect(r.removed.length).toBe(2);
            const left = listBackups(root);
            expect(left.map((b) => b.name)).toStrictEqual([
                '2026-12-04T00-00-00-000Z.steuer-backup.tar.age',
                '2026-12-03T00-00-00-000Z',
            ]);
            expect(left[0].encrypted).toBe(true);
        });
    });
};

/** The books on several devices: joining, following, a server in between, taking over. Loopback only. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { enqueueApproval, listApprovals, migrate, openLedger, upsertContact } from '@steuererklaerung/store';

import type { BackupSources } from '../../../src/core/actions/backup.ts';
import { DeviceFiles, type DeviceNode, pairWithCode } from '../../../src/core/devices/index.ts';
import {
    becomeMainDevice,
    joinDevice,
    readVaultState,
    startInstance,
    syncStatus,
    vaultStatePath,
    writeVaultState,
    type VaultState,
} from '../../../src/core/vault/index.ts';

const AT = '2026-01-01T00:00:00.000Z';

async function until(check: () => boolean): Promise<boolean> {
    for (let i = 0; i < 200; i++) {
        if (check()) return true;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return check();
}

/** One device: its keys, its books in a directory of its own, and its running node. */
class Machine {
    readonly files: DeviceFiles;
    readonly sources: BackupSources;
    readonly log: string[] = [];
    backups = 0;
    node: DeviceNode | undefined;

    constructor(readonly dir: string) {
        this.files = new DeviceFiles(join(dir, 'devices'), undefined);
        this.sources = {
            manifestPath: join(dir, 'config', 'steuererklaerung.json'),
            storeDir: join(dir, 'store'),
            ledgerPath: join(dir, 'store', 'ledger.db'),
        };
        mkdirSync(this.sources.storeDir, { recursive: true });
        mkdirSync(dirname(this.sources.manifestPath), { recursive: true });
    }

    async start(): Promise<this> {
        this.node = await startInstance({
            files: this.files,
            appVersion: '1.0.0',
            port: 0,
            host: '127.0.0.1',
            addresses: (port) => [`127.0.0.1:${port}`],
            beacon: false,
            link: { baseDelayMs: 25, watch: async () => () => undefined },
            refreshMs: 25,
            log: (line) => this.log.push(line),
            vault: { sources: () => this.sources, backup: async () => void this.backups++ },
        });
        return this;
    }

    async stop(): Promise<void> {
        await this.node?.stop();
        this.node = undefined;
    }

    get id(): string {
        return this.files.identity().deviceId;
    }

    get state(): VaultState {
        return readVaultState(vaultStatePath(this.files.dir));
    }

    async pairWith(other: Machine): Promise<void> {
        const offer = other.node!.openPairing();
        await pairWithCode(offer.uri, this.files);
        await offer.done;
    }

    join(other: Machine, role: 'client' | 'server' = 'client'): Promise<unknown> {
        return joinDevice(other.id, role, { files: this.files, backup: async () => ({ path: '/backup' }) });
    }

    /** Restart with a state somebody made up from what this device knows of the main device. */
    async claim(main: Machine, change: Partial<VaultState>): Promise<void> {
        await this.stop();
        writeVaultState({ ...main.state, ...change }, vaultStatePath(this.files.dir));
        await this.start();
    }

    ledger<T>(fn: (db: ReturnType<typeof openLedger>) => T): T {
        const db = openLedger(this.sources.ledgerPath);
        try {
            migrate(db);
            return fn(db);
        } finally {
            db.close();
        }
    }

    contact(id: string, name: string): void {
        this.ledger((db) => {
            db.prepare("INSERT OR IGNORE INTO entities(id, name) VALUES('muster', 'Muster')").run();
            upsertContact(db, { id, entityId: 'muster', name }, AT);
        });
    }

    contacts(): string[] {
        return this.ledger((db) => db.prepare('SELECT name FROM contacts ORDER BY name').all()).map(
            (row) => (row as { name: string }).name,
        );
    }

    write(path: string, content: string): void {
        const file = join(this.dir, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }

    read(path: string): string | null {
        const file = join(this.dir, path);
        return existsSync(file) ? readFileSync(file, 'utf-8') : null;
    }
}

export default async () => {
    await describe('the books on several devices', async () => {
        let dir = '';
        let machines: Machine[] = [];
        const machine = async (name: string): Promise<Machine> => {
            const made = new Machine(join(dir, name));
            machines.push(made);
            return made.start();
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-vault-'));
            machines = [];
        });
        afterEach(async () => {
            await Promise.all(machines.map((m) => m.stop()));
            rmSync(dir, { recursive: true, force: true });
        });

        /** A main device with something of every kind in its books. */
        const withBooks = async (): Promise<Machine> => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            main.write('config/steuererklaerung.json', '{"version":1,"entities":[]}');
            main.write('config/invoices/2026/r1.pdf', '%PDF-1.4');
            main.write('store/konto.ndjson', '{"id":"t1"}\n');
            main.write('store/documents/muster/ab/abc.pdf', 'beleg');
            main.ledger((db) =>
                db
                    .prepare(
                        `INSERT INTO documents (id, entity_id, title, created, added, filename, file_path, created_by)
                         VALUES ('abc', 'muster', 'Beleg', '2026-01-01', '2026-01-01', 'abc.pdf', ?, 'test')`,
                    )
                    .run(join(main.sources.storeDir, 'documents', 'muster', 'ab', 'abc.pdf')),
            );
            return main;
        };

        await it('gives a joined device the whole books, and every later change', async () => {
            const main = await withBooks();
            const laptop = await machine('laptop');
            laptop.contact('own', 'Nur hier');
            laptop.write('store/alt.ndjson', '{"id":"old"}\n');
            laptop.ledger((db) =>
                enqueueApproval(
                    db,
                    { id: 'apr_1', session: 's', tool: 't', kind: 'generic', args: {}, summary: '' },
                    AT,
                ),
            );

            await laptop.pairWith(main);
            await laptop.join(main);
            expect(await until(() => laptop.state.version === 1)).toBe(true);

            expect(laptop.contacts()).toStrictEqual(['Erika Muster']);
            expect(laptop.read('store/konto.ndjson')).toBe('{"id":"t1"}\n');
            expect(laptop.read('config/steuererklaerung.json')).toBe('{"version":1,"entities":[]}');
            expect(laptop.read('config/invoices/2026/r1.pdf')).toBe('%PDF-1.4');
            // What was only here is gone (it is in the backup); what belongs to the device stays.
            expect(laptop.read('store/alt.ndjson')).toBe(null);
            expect(laptop.ledger((db) => listApprovals(db)).length).toBe(1);
            // The document is found on this device.
            const path = laptop.ledger((db) => db.prepare('SELECT file_path FROM documents').get()) as {
                file_path: string;
            };
            expect(path.file_path).toBe(join(laptop.sources.storeDir, 'documents', 'muster', 'ab', 'abc.pdf'));
            expect(readFileSync(path.file_path, 'utf-8')).toBe('beleg');

            main.contact('c2', 'Max Muster');
            expect(await until(() => laptop.state.version === 2)).toBe(true);
            expect(laptop.contacts()).toStrictEqual(['Erika Muster', 'Max Muster']);
            // Only the ledger changed, so only the ledger travelled.
            expect(laptop.log.at(-1)).toContain('(1 files)');
            // Reading the books is no change.
            main.contacts();
            await new Promise((resolve) => setTimeout(resolve, 300));
            expect(main.state.version).toBe(2);
        });

        await it('gives nothing to a device that is only paired', async () => {
            const main = await withBooks();
            const other = await machine('other');
            other.contact('own', 'Nur hier');
            await other.pairWith(main);
            expect(await until(() => main.node!.connected(other.id))).toBe(true);
            await new Promise((resolve) => setTimeout(resolve, 300));
            expect(other.contacts()).toStrictEqual(['Nur hier']);
            expect(main.state.vaultId).toBe(null);
            expect(other.state.role).toBe('main');
        });

        await it('passes the books on through a server, without the main device', async () => {
            const main = await withBooks();
            const server = await machine('server');
            await server.pairWith(main);
            await server.join(main, 'server');
            expect(await until(() => server.state.version === 1)).toBe(true);
            expect(await until(() => server.backups > 0)).toBe(true);
            await main.stop();
            // A stopped device leaves no copies of the books behind.
            expect(readdirSync(join(main.files.dir, 'outgoing'))).toStrictEqual([]);

            const phone = await machine('phone');
            await phone.pairWith(server);
            await phone.join(server);
            expect(await until(() => phone.state.version === 1)).toBe(true);
            expect(phone.contacts()).toStrictEqual(['Erika Muster']);
            expect(phone.state.mainId).toBe(main.id);
            expect(phone.read('store/documents/muster/ab/abc.pdf')).toBe('beleg');

            // Also after a restart of the server.
            await server.stop();
            await server.start();
            const tablet = await machine('tablet');
            await tablet.pairWith(server);
            await tablet.join(server);
            expect(await until(() => tablet.state.version === 1)).toBe(true);
        });

        await it('lets another device take over, and stops the former main device', async () => {
            const main = await withBooks();
            const laptop = await machine('laptop');
            await laptop.pairWith(main);
            await laptop.join(main);
            expect(await until(() => laptop.state.version === 1)).toBe(true);

            expect(becomeMainDevice(laptop.files).epoch).toBe(1);
            await laptop.stop();
            await laptop.start();
            expect(await until(() => main.state.supersededBy?.id === laptop.id)).toBe(true);
            expect(syncStatus(main.files).changesBooks).toBe(false);
            expect(syncStatus(laptop.files).changesBooks).toBe(true);

            // The former main device joins, and follows.
            await main.join(laptop);
            laptop.contact('c3', 'Neu vom neuen Hauptgerät');
            expect(await until(() => main.contacts().includes('Neu vom neuen Hauptgerät'))).toBe(true);
            expect(main.state.epoch).toBe(1);
        });

        await it('follows nobody who only claims to be the main device', async () => {
            const main = await withBooks();
            const laptop = await machine('laptop');
            await laptop.pairWith(main);
            await laptop.join(main);
            expect(await until(() => laptop.state.version === 1)).toBe(true);
            const other = await machine('other');
            other.contact('x', 'Untergeschoben');
            await other.pairWith(laptop);
            await main.stop();
            // As the main device itself, and as a server that has a newer state.
            for (const role of ['main', 'server'] as const) {
                await other.claim(main, { role, version: 50 });
                expect(await until(() => laptop.node!.connected(other.id))).toBe(true);
                await new Promise((resolve) => setTimeout(resolve, 300));
                expect(laptop.state.version).toBe(1);
                expect(laptop.contacts()).toStrictEqual(['Erika Muster']);
            }
        });

        await it('gives way neither to a claim in another name nor to a made-up epoch', async () => {
            const main = await withBooks();
            const laptop = await machine('laptop');
            await laptop.pairWith(main);
            await laptop.join(main);
            expect(await until(() => laptop.state.version === 1)).toBe(true);
            for (const [change, stops] of [
                [{ epoch: 5 }, false],
                [{ epoch: 2_000_000, mainId: laptop.id }, false],
                [{ epoch: 5, mainId: laptop.id }, true],
            ] as const) {
                await laptop.claim(main, { role: 'main', ...change });
                expect(await until(() => main.node!.connected(laptop.id))).toBe(true);
                await new Promise((resolve) => setTimeout(resolve, 200));
                expect(main.state.supersededBy !== null).toBe(stops);
            }
        });

        await it('points no document at a file outside the store', async () => {
            const main = await withBooks();
            main.ledger((db) => db.prepare("UPDATE documents SET file_path = '/etc/hostname'").run());
            const laptop = await machine('laptop');
            await laptop.pairWith(main);
            await laptop.join(main);
            expect(await until(() => laptop.state.version === 1)).toBe(true);
            const row = laptop.ledger((db) => db.prepare('SELECT file_path FROM documents').get());
            expect((row as { file_path: string }).file_path).toBe('');
        });

        await it('refuses to take over what never arrived', async () => {
            const main = await machine('main');
            const laptop = await machine('laptop');
            await laptop.pairWith(main);
            let code = '';
            const attempt = (): void => {
                try {
                    becomeMainDevice(laptop.files);
                } catch (err) {
                    code = (err as { code: string }).code;
                }
            };
            attempt();
            expect(code).toBe('already-main');
            // Nothing arrived yet, so the way back to the own books is open …
            await laptop.stop();
            await laptop.join(main);
            becomeMainDevice(laptop.files);
            expect(laptop.state.joinedAt).toBe(null);
            expect(laptop.state.role).toBe('main');
            // … but not to a copy of somebody else's.
            await laptop.start();
            main.contact('c1', 'Erika Muster');
            await laptop.join(main);
            expect(await until(() => laptop.state.version === 1)).toBe(true);
            await laptop.stop();
            await laptop.join(main);
            attempt();
            expect(code).toBe('nothing-received');
        });

        await it('says so when the joined device is a client itself, or has no books', async () => {
            const main = await machine('main');
            const laptop = await machine('laptop');
            laptop.write('store/konto.ndjson', '{"id":"t1"}\n');
            await laptop.pairWith(main);
            await laptop.join(main);
            await new Promise((resolve) => setTimeout(resolve, 300));
            expect(laptop.state.version).toBe(0);
            expect(laptop.read('store/konto.ndjson')).toBe('{"id":"t1"}\n');

            const phone = await machine('phone');
            await phone.pairWith(laptop);
            await phone.join(laptop);
            expect(await until(() => syncStatus(phone.files).progress?.error?.code === 'joined-client')).toBe(true);
        });

        await it('changes nothing when the backup before joining fails', async () => {
            const main = await machine('main');
            const laptop = await machine('laptop');
            await laptop.pairWith(main);
            // The backup only runs when there is something to lose, so point the app at some books.
            const before = process.env.LEDGER_DB_PATH;
            laptop.contact('own', 'Nur hier');
            process.env.LEDGER_DB_PATH = laptop.sources.ledgerPath;
            let failed = '';
            try {
                await joinDevice(main.id, 'client', {
                    files: laptop.files,
                    backup: async () => {
                        throw new Error('disk full');
                    },
                }).catch((err: Error) => (failed = err.message));
            } finally {
                process.env.LEDGER_DB_PATH = before;
            }
            expect(failed).toBe('disk full');
            expect(laptop.state.role).toBe('main');
        });
    });
};

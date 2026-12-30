/** Devices for the tests of the shared books: each with its own keys, books and running node. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { listCommands, migrate, openLedger, upsertContact, type CommandJournalEntry } from '@steuererklaerung/store';

import type { BackupSources } from '../../src/core/actions/backup.ts';
import { CATALOG } from '../../src/core/commands/catalog/index.ts';
import { uuidv7, type CommandEnvelope } from '../../src/core/commands/envelope.ts';
import { executeCommand, runWithoutJournal } from '../../src/core/commands/execute.ts';
import type { ActionDefinition } from '../../src/core/commands/registry.ts';
import { DeviceFiles, type DeviceNode, pairWithCode } from '../../src/core/devices/index.ts';
import {
    joinDevice,
    mayChangeBooks,
    pendingChanges,
    readVaultState,
    setSharedFolder,
    startInstance,
    vaultStatePath,
    writeVaultState,
    type PendingChange,
    type VaultState,
} from '../../src/core/vault/index.ts';
import { askMainDevice, runOnCopy } from '../../src/core/vault/send.ts';

export const AT = '2026-01-01T00:00:00.000Z';

export async function until(check: () => boolean): Promise<boolean> {
    for (let i = 0; i < 200; i++) {
        if (check()) return true;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return check();
}

/** One device: its keys, its books in a directory of its own, and its running node. */
export class Machine {
    readonly files: DeviceFiles;
    readonly sources: BackupSources;
    readonly log: string[] = [];
    backups = 0;
    /** Stand-ins for actions of the catalog, for what a test must not reach. */
    actions: Record<string, ActionDefinition> = {};
    node: DeviceNode | undefined;
    /** How often a new state goes into the shared folder; at once here. */
    folderMs = 0;
    /** Kept over a restart, as the real one is: the other devices know the address. */
    #port = 0;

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
            port: this.#port,
            host: '127.0.0.1',
            addresses: (port) => [`127.0.0.1:${port}`],
            beacon: false,
            link: { baseDelayMs: 25, maxDelayMs: 100, watch: async () => () => undefined },
            refreshMs: 25,
            log: (line) => this.log.push(line),
            vault: {
                sources: () => this.sources,
                backup: async () => void this.backups++,
                folderMs: this.folderMs,
                action: (name) => this.actions[name] ?? CATALOG[name],
            },
        });
        this.#port = this.node.port;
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

    /** Exchange the books through a folder too. */
    share(folder: string | null): void {
        setSharedFolder(folder, { files: this.files, sources: this.sources });
    }

    /** Restart with a state somebody made up from what this device knows of the main device. */
    async claim(main: Machine, change: Partial<VaultState>): Promise<void> {
        await this.stop();
        writeVaultState({ ...main.state, ...change }, vaultStatePath(this.files.dir));
        await this.start();
    }

    /**
     * Run a write of the catalog on this device, as `runAction` does with the app's own files. With
     * `mayWait` the answer is "waiting" when the change is kept for later.
     */
    async run(
        name: string,
        input: Record<string, unknown>,
        { mayWait, ...over }: Partial<CommandEnvelope> & { mayWait?: boolean } = {},
    ): Promise<unknown> {
        const action = this.actions[name] ?? CATALOG[name];
        const dbPath = this.sources.ledgerPath;
        const envelope: CommandEnvelope = {
            id: uuidv7(),
            device: this.id,
            epoch: this.state.epoch,
            action: name,
            schema: action.schemaVersion,
            input,
            origin: 'desktop',
            createdAt: new Date().toISOString(),
            ...over,
        };
        const result = mayChangeBooks(this.state)
            ? await executeCommand(envelope, { action, dbPath })
            : await runOnCopy(envelope, action, (here) => runWithoutJournal(here, { action, dbPath }), {
                  dir: this.files.dir,
                  dbPath,
                  mayWait,
              });
        return result.waiting ? 'waiting' : result.answer;
    }

    /** Ask the main device to answer a read. */
    ask(name: string, input: Record<string, unknown>): Promise<unknown> {
        return askMainDevice(this.actions[name] ?? CATALOG[name], input, 'desktop', { dir: this.files.dir });
    }

    /** What lies in the outbox, as text. */
    outbox(): string[] {
        const dir = join(this.files.dir, 'outbox');
        return existsSync(dir) ? readdirSync(dir).map((name) => readFileSync(join(dir, name), 'utf-8')) : [];
    }

    get pending(): PendingChange[] {
        return pendingChanges(this.files);
    }

    journal(): CommandJournalEntry[] {
        return this.ledger((db) => listCommands(db));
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

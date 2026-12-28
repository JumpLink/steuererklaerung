/** What a device that only holds a copy refuses, and what a received state may not contain. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { generateIdentity } from '@gjsify/peer';
import {
    migrate,
    openLedger,
    SCHEMA_VERSION,
    setStoreReadOnly,
    upsertContact,
    writeCursors,
} from '@steuererklaerung/store';
import { z } from 'zod';

import { listApprovalRequests, requestApproval } from '../../../src/core/actions/assistant/approvals.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { defineAction } from '../../../src/core/commands/registry.ts';
import { writeManifestAtomic } from '../../../src/core/config/manifest.ts';
import { applySnapshot, assertReadable } from '../../../src/core/vault/apply.ts';
import {
    parseSnapshotList,
    signSnapshotList,
    vaultTarget,
    type SnapshotList,
} from '../../../src/core/vault/snapshot.ts';
import { guardStore, readVaultState, vaultStatePath, writeVaultState } from '../../../src/core/vault/state.ts';

const list = (change: Partial<SnapshotList> = {}): SnapshotList => ({
    format: 1,
    vaultId: 'v',
    mainId: 'm',
    epoch: 0,
    version: 1,
    contentId: '0'.repeat(64),
    createdAt: '2026-01-01T00:00:00.000Z',
    ledgerSchema: SCHEMA_VERSION,
    manifestVersion: 1,
    files: [{ path: 'ledger.db', size: 1, sha256: '0'.repeat(64) }],
    ...change,
});

const codeOf = (fn: () => unknown): string => {
    try {
        fn();
        return '';
    } catch (err) {
        return (err as { code?: string }).code ?? (err as Error).message;
    }
};

export default async () => {
    await describe('a device that holds a copy', async () => {
        let dir = '';
        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-copy-'));
            vi.stubEnv('XDG_DATA_HOME', join(dir, 'data'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', join(dir, 'store'));
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            const db = openLedger(join(dir, 'ledger.db'));
            migrate(db);
            db.close();
            guardStore();
        });
        afterEach(async () => {
            setStoreReadOnly(() => false);
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });
        const follow = (): unknown =>
            writeVaultState({ ...readVaultState(), role: 'client', joinedAt: 'main', vaultId: 'v', version: 1 });
        const action = (onCopy?: 'here') =>
            defineAction({
                name: 'probe',
                description: 'probe',
                schemaVersion: 1,
                input: z.object({}),
                effects: 'local',
                onCopy,
                run: () => 'ran',
            });
        const journal = (): number => {
            const db = openLedger(join(dir, 'ledger.db'));
            const row = db.prepare('SELECT COUNT(*) AS n FROM command_journal').get() as { n: number };
            db.close();
            return row.n;
        };

        await it('refuses a write to the books and runs what is its own, without a journal row', async () => {
            expect(await runAction('probe', {}, { origin: 'cli', action: action() })).toBe('ran');
            expect(journal()).toBe(1);
            follow();
            let code = '';
            await runAction('probe', {}, { origin: 'cli', action: action() }).catch((e) => (code = e.code));
            expect(code).toBe('not-main');
            expect(await runAction('probe', {}, { origin: 'cli', action: action('here') })).toBe('ran');
            expect(journal()).toBe(1);
        });

        await it('joins a main device without a word about the journal it no longer keeps', async () => {
            const join = { ...action('here'), effects: 'external' as const, run: follow };
            const said: unknown[] = [];
            const real = console.error;
            console.error = (...args: unknown[]) => void said.push(args);
            await runAction('probe', {}, { origin: 'cli', action: join }).finally(() => (console.error = real));
            expect(said).toStrictEqual([]);
            expect(journal()).toBe(0);
        });

        await it('refuses a writer that goes past the commands, but still reads', async () => {
            follow();
            const db = openLedger(join(dir, 'ledger.db'));
            migrate(db); // every read does this first
            expect(codeOf(() => upsertContact(db, { entityId: 'e', name: 'X' }, 'now'))).not.toBe('');
            expect((db.prepare('SELECT COUNT(*) AS n FROM contacts').get() as { n: number }).n).toBe(0);
            db.close();
            expect(codeOf(() => writeCursors({}))).toContain('main device');
            expect(codeOf(() => writeManifestAtomic(join(dir, 'm.json'), {}))).toContain('main device');
            // The approval queue is this device's own.
            const signalPath = join(dir, 'signal');
            requestApproval({ session: 's', tool: 't', kind: 'generic', args: {}, summary: '' }, { signalPath });
            expect(listApprovalRequests().length).toBe(1);
        });

        await it('does not take an unreadable role for the main device', async () => {
            follow();
            writeFileSync(vaultStatePath(), '{"role":');
            expect(codeOf(() => readVaultState())).toBe('state-unreadable');
        });
    });

    await describe('a received state', async () => {
        const sources = { manifestPath: '/ws/m.json', storeDir: '/ws/store', ledgerPath: '/ws/store/ledger.db' };

        await it('names only files that belong to the books', async () => {
            expect(vaultTarget('store/documents/a/b.pdf', sources)).toBe('/ws/store/documents/a/b.pdf');
            expect(vaultTarget('invoices/r.pdf', sources)).toBe('/ws/invoices/r.pdf');
            expect(vaultTarget('ledger.db', sources)).toBe('/ws/store/ledger.db');
            expect(vaultTarget('config/steuererklaerung.json', sources)).toBe('/ws/m.json');
            for (const bad of [
                '../x',
                '/etc/passwd',
                'store/../../x',
                'store//x',
                'store/.hidden',
                'store/ledger.db',
                'store/ledger.db-wal',
                'store',
                'config/other.json',
                'store\\..\\x',
                'store/a\0b',
                'devices/identity.json',
            ]) {
                expect(codeOf(() => vaultTarget(bad, sources))).toBe('bad-snapshot');
            }
        });

        await it('is refused when it is newer than the app, or no list at all', async () => {
            expect(codeOf(() => assertReadable(list({ ledgerSchema: SCHEMA_VERSION + 1 })))).toBe('newer-app');
            expect(codeOf(() => assertReadable(list({ manifestVersion: 99 })))).toBe('newer-app');
            const climbing = list();
            climbing.files.push({ path: '../x', size: 1, sha256: '0'.repeat(64) });
            expect(codeOf(() => applySnapshot(climbing, new Map(), sources))).toBe('bad-snapshot');
            expect(codeOf(() => assertReadable(list({ files: [] })))).toBe('bad-snapshot');
            expect(codeOf(() => parseSnapshotList('{"format":2}'))).toBe('bad-snapshot');
        });

        await it('is taken only with the signature of the main device it names', async () => {
            const main = generateIdentity();
            const own = list({ mainId: main.deviceId });
            const signed = signSnapshotList(own, main);
            expect(parseSnapshotList(signed).version).toBe(1);
            // Not signed at all, signed by somebody else, or changed on the way.
            expect(codeOf(() => parseSnapshotList(JSON.stringify(own)))).toBe('bad-snapshot');
            expect(codeOf(() => parseSnapshotList(signSnapshotList(own, generateIdentity())))).toBe('bad-snapshot');
            const changed = JSON.parse(signed) as { text: string };
            changed.text = JSON.stringify({ ...own, version: 2 });
            expect(codeOf(() => parseSnapshotList(JSON.stringify(changed)))).toBe('bad-snapshot');
        });
    });
};

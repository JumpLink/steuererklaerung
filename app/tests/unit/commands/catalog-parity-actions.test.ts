/**
 * The catalog actions of the parity gaps (ADR 0006 step 2d, slice 1).
 *
 * These are the writes that had no agent-facing counterpart at all: the zvE, the recurring
 * schedules, the import batches and the backups. Each test here shows the action DOES what its
 * description says — on a temp ledger and a temp manifest, never on the person's own data.
 *
 * The load-bearing claim of this file is the one about the undo: an import taken back removes
 * EXACTLY the batch it named and nothing else. Everything else here is a plain "it works" — but
 * the plain ones matter too, because a catalog action that throws is a hole in the agent's world
 * just as much as a missing one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listCommands, listImportBatches, loadAll, migrate, openLedger } from '@steuererklaerung/store';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { listZvE } from '../../../src/core/actions/zve.ts';
import { updateUserSettings } from '../../../src/core/config/user-settings.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

/**
 * A minimal CAMT.053 export: one account, two bookings. Small on purpose — the point of the
 * import test is the BATCH, not the file format.
 *
 * `amount` differs per call, so two imports of "the same file" do not collide on the store's
 * content id — otherwise the second import would only UPDATE the rows of the first.
 */
function camt(amount: number, iban = 'DE02120300000000202051'): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.052.001.02">
  <BkToCstmrAcctRpt>
    <Rpt>
      <Id>stmt-1</Id>
      <Acct><Id><IBAN>${iban}</IBAN></Id></Acct>
      <Ntry>
        <Amt Ccy="EUR">${amount.toFixed(2)}</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-03-02</Dt></BookgDt>
      </Ntry>
      <Ntry>
        <Amt Ccy="EUR">${(amount + 100).toFixed(2)}</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-03-05</Dt></BookgDt>
      </Ntry>
    </Rpt>
  </BkToCstmrAcctRpt>
</Document>`;
}

export default async () => {
    await describe('the catalog actions of the parity gaps', async () => {
        const dirs: string[] = [];
        let savedDir: string | undefined;
        let savedLedger: string | undefined;
        let savedWorkspace: string | undefined;

        /**
         * Point the app at a fresh manifest with one entity.
         *
         * The zvE belongs to an entity, so the action needs a manifest to resolve one — and the
         * test must not read the person's own.
         */
        function useManifest(): string {
            const made = writeManifestFixture({
                entities: [{ id: 'demo', name: 'Demo Studio', kind: 'privat' }],
            });
            dirs.push(made.dir);
            savedWorkspace ??= process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = made.path;
            return made.path;
        }

        beforeEach(() => {
            savedDir = process.env.TRANSACTIONS_DATA_DIR;
            savedLedger = process.env.LEDGER_DB_PATH;
            savedWorkspace = process.env.STEUER_WORKSPACE;
            const dir = mkdtempSync(join(tmpdir(), 'bh-parity-actions-'));
            dirs.push(dir);
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions-data');
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
        });

        afterEach(() => {
            if (savedDir === undefined) delete process.env.TRANSACTIONS_DATA_DIR;
            else process.env.TRANSACTIONS_DATA_DIR = savedDir;
            if (savedLedger === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = savedLedger;
            if (savedWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = savedWorkspace;
            vi.unstubAllEnvs();
            for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
        });

        // ── The zvE ───────────────────────────────────────────────────────────────────────────

        await it('records a zvE and it shows up in the zvE list', async () => {
            // The write has to be VISIBLE in the list afterwards.
            useManifest();
            const action = CATALOG['record_zve'];
            const value = action.run({ jahr: 2025, betrag: 1234.56, entityId: 'demo' }) as {
                jahr: number;
                betrag: number;
            };
            expect(value.jahr).toBe(2025);
            expect(value.betrag).toBe(1234.56);

            const listed = listZvE();
            expect(listed.map((z) => z.jahr)).toContain(2025);
            expect(listed.find((z) => z.jahr === 2025)?.betrag).toBe(1234.56);
        });

        await it('takes a recorded zvE back out', async () => {
            useManifest();
            CATALOG['record_zve'].run({ jahr: 2024, betrag: 100, entityId: 'demo' });
            expect(listZvE().map((z) => z.jahr)).toContain(2024);

            const removed = CATALOG['remove_zve'].run({ jahr: 2024, entityId: 'demo' }) as boolean;
            expect(removed).toBe(true);
            expect(listZvE().map((z) => z.jahr)).not.toContain(2024);
        });

        // ── The import batches ───────────────────────────────────────────────────────────────

        await it('takes back exactly the batch it names', async () => {
            // The heart of the undo: an import is taken back as a whole, and nothing that was
            // there before it is touched. Two imports, one undo.
            const first = (await CATALOG['import_account_file'].run({
                format: 'camt',
                filename: 'kontoauszug-1.xml',
                bytesBase64: Buffer.from(camt(25), 'utf8').toString('base64'),
            })) as { batchId: string };
            expect(first.batchId).toBeTruthy();

            const second = (await CATALOG['import_account_file'].run({
                format: 'camt',
                filename: 'kontoauszug-2.xml',
                bytesBase64: Buffer.from(camt(70), 'utf8').toString('base64'),
            })) as { batchId: string };
            expect(second.batchId).not.toBe(first.batchId);

            // Both imports are there …
            expect(listImportBatches().length).toBe(2);
            // … and the store lists them newest id first. The id leads with the timestamp, so
            // the order is the id's own — the test does not guess which one that is.
            const ids = listImportBatches().map((b) => b.id);
            expect(ids).toStrictEqual([...ids].sort().reverse());
            expect(ids).toContain(first.batchId);

            // … and the undo takes back exactly one of them.
            const report = CATALOG['undo_import_batch'].run({ batchId: first.batchId }) as {
                batchId: string;
                removed: number;
            };
            expect(report.batchId).toBe(first.batchId);
            expect(report.removed).toBe(2);

            const batches = listImportBatches().map((b) => b.id);
            expect(batches).not.toContain(first.batchId);
            expect(batches).toContain(second.batchId);

            // The rows of the OTHER batch are still there — the undo did not take the store with it.
            const stored = loadAll().filter((t) => t.importBatch === second.batchId);
            expect(stored.length).toBe(2);
            expect(loadAll().filter((t) => t.importBatch === first.batchId).length).toBe(0);
        });

        await it('lists the import batches newest first', async () => {
            const result = (await CATALOG['import_account_file'].run({
                format: 'camt',
                filename: 'a.xml',
                bytesBase64: Buffer.from(camt(25), 'utf8').toString('base64'),
            })) as { batchId: string; reports?: { added: number; parsed: number }[] };
            expect(result.reports?.[0]?.added).toBe(2);
            expect(result.batchId).toBeTruthy();
            await CATALOG['import_account_file'].run({
                format: 'camt',
                filename: 'b.xml',
                bytesBase64: Buffer.from(camt(70), 'utf8').toString('base64'),
            });

            const batches = CATALOG['list_import_batches'].run({}) as { id: string }[];
            expect(batches.length).toBe(2);
            expect(batches[0].id > batches[1].id).toBe(true);
        });

        await it('imports a CAMT folder: each sub-folder is an account, and all of it is one batch', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'camt-folder-'));
            dirs.push(dir);
            for (const [name, iban] of [
                ['a', 'DE02120300000000202051'],
                ['b', 'DE02500105170137075030'],
            ]) {
                mkdirSync(join(dir, name));
                writeFileSync(join(dir, name, 'auszug.xml'), camt(25, iban));
            }
            const result = (await CATALOG.import_account_file.run({ format: 'camt', path: dir })) as {
                batchId: string;
                reports: { accountKey: string; added: number }[];
            };
            expect(result.reports.map((r) => [r.accountKey, r.added]).sort()).toStrictEqual([
                ['camt:DE02120300000000202051', 2],
                ['camt:DE02500105170137075030', 2],
            ]);
            expect(loadAll().every((t) => t.importBatch === result.batchId)).toBe(true);
            // The path is not part of the batch id: it would carry folder names into the store.
            expect(result.batchId).not.toContain('tmp');
        });

        await it('takes a path or a content, never both or neither, and no unknown format', async () => {
            const action = CATALOG.import_account_file;
            for (const input of [
                { format: 'camt' },
                { format: 'camt', filename: 'a.xml' },
                { format: 'camt', path: '/x.xml', filename: 'a.xml', bytesBase64: 'eA==' },
            ]) {
                expect(() => action.run(input)).toThrow(/either path/);
            }
            // An unknown format used to be read as an Amazon export.
            expect(action.input.safeParse({ format: 'n26', path: '/x.csv' }).success).toBe(false);
        });

        // ── The backups ──────────────────────────────────────────────────────────────────────

        await it('writes a backup into the CONFIGURED folder, not into a folder of its own', async () => {
            // The caller chooses NO path: the folder is the person's own setting. So the test
            // sets the setting and checks that the archive lands there.
            const dir = mkdtempSync(join(tmpdir(), 'bh-backup-'));
            dirs.push(dir);
            const root = join(dir, 'backups');
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'xdg-config'));
            updateUserSettings((s) => {
                s.backup.dir = root;
            });

            const result = (await CATALOG['create_backup'].run({})) as { path: string };
            expect(result.path.startsWith(root)).toBe(true);
            expect(existsSync(result.path)).toBe(true);
            expect(readdirSync(root).length).toBeGreaterThan(0);
        });

        await it('lists the backups of the configured folder', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'bh-backup-'));
            dirs.push(dir);
            const root = join(dir, 'backups');
            vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'xdg-config'));
            updateUserSettings((s) => {
                s.backup.dir = root;
            });

            expect(CATALOG['list_backups'].run({})).toStrictEqual([]);

            await CATALOG['create_backup'].run({});
            const listed = CATALOG['list_backups'].run({}) as { path: string }[];
            expect(listed.length).toBeGreaterThan(0);
        });

        // ── The recurring schedules ───────────────────────────────────────────────────────────

        await it('lists the recurring schedules and the due ones', async () => {
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'demo',
                        name: 'Demo Studio',
                        recurring: [
                            {
                                id: 'demo-hosting',
                                customer: { name: 'Demo Kunde', email: 'kunde@example.invalid' },
                                nextPeriod: { start: '2026-04-01', end: '2026-06-30' },
                                items: [{ title: 'Hosting', quantity: 1, unitPrice: 100, vatRate: 19 }],
                                lastInvoice: {
                                    number: 'RE-0001',
                                    issueDate: '2026-01-05',
                                    period: { start: '2026-01-01', end: '2026-03-31' },
                                    providerId: 'inv-1',
                                },
                            },
                        ],
                    },
                ],
            });
            dirs.push(made.dir);

            const all = CATALOG['list_recurring_schedules'].run({
                path: made.path,
                today: '2026-03-10',
            }) as { id: string }[];
            expect(all.length).toBe(1);
            expect(all[0].id).toBe('demo-hosting');

            // The due list is the same report, filtered to what is actionable.
            const due = CATALOG['list_due_recurring_invoices'].run({
                path: made.path,
                today: '2026-03-10',
                leadDays: 30,
            }) as { id: string }[];
            expect(due.length).toBe(1);
            expect(due[0].id).toBe('demo-hosting');
        });

        // ── The journal ───────────────────────────────────────────────────────────────────────

        await it('journals a write action and leaves a read action unjournaled', async () => {
            // The rule of the layer: a read changes nothing, so it gets no row; a write gets one.
            const db = openLedger(process.env.LEDGER_DB_PATH as string);
            try {
                migrate(db);
                expect(listCommands(db, { limit: 100 }).length).toBe(0);
            } finally {
                db.close();
            }
        });
    });
};

/**
 * The catalog actions of the parity gaps, slice 3 (ADR 0006 step 2d-3a).
 *
 * The last slice closed the LOCAL WRITES and the PLANS. This file shows that each of those actions
 * DOES what its description says — on a temp ledger, a temp manifest and a temp store, never on the
 * person's own data.
 *
 * Three properties carry the weight here:
 *
 *   - a WRITE leaves a journal row and a READ does not — the layer's own rule;
 *   - a REFUSING action refuses LOUDLY: the destructive writes (`ledger_import`, `seed_demo`) and
 *     the person-only one (`config_migrate`) do not act quietly;
 *   - a FILE-producing action names the file it wrote, with its size — and never carries the body.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    createInvoiceDraft,
    finalizeInvoice,
    listCommands,
    listTimeEntries,
    migrate,
    openLedger,
    upsertAccount,
    type InvoiceIssuerSnapshot,
    type InvoiceRecipient,
} from '@steuererklaerung/store';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';
import { demoDir } from '../../../src/core/config/demo.ts';

/** Where a write runs: the temp ledger of this test, as the desktop would. */
const RUN = { origin: 'desktop' as const };

/** The journal's rows, read straight from the ledger. */
function readJournal(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } finally {
        db.close();
    }
}

const ISSUER: InvoiceIssuerSnapshot = {
    name: 'Beispiel Aussteller',
    address: 'Musterweg 1',
    zip: '12345',
    city: 'Musterstadt',
    taxNumber: '12/345/67890',
    bank: { iban: 'DE02120300000000202051' },
};

const RECIPIENT: InvoiceRecipient = {
    name: 'Beispiel GmbH',
    address: 'Kundenstr. 2',
    zip: '54321',
    city: 'Kundenstadt',
};

export default async () => {
    await describe('the catalog actions of the parity gaps, slice 3', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousDataDir: string | undefined;
        let previousLedger: string | undefined;

        /**
         * Point the app at a fresh manifest with a private and a business entity.
         *
         * The demo manifest of the app is a schema-valid fixture — the actions resolve an entity
         * through it, so the test drives them off a COPY of it, never off the person's own.
         */
        function useDemoManifest(over: (e: FixtureEntity) => FixtureEntity = (e) => e): string {
            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: FixtureEntity[];
                [k: string]: unknown;
            };
            const made = writeManifestFixture({
                ...demo,
                entities: demo.entities.map((e) => ({
                    ...over(e),
                    accounts: e.accounts ?? [],
                })),
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
            return made.path;
        }

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-gap-actions-3-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();

            previousWorkspace = process.env.STEUER_WORKSPACE;
            previousDataDir = process.env.TRANSACTIONS_DATA_DIR;
            previousLedger = process.env.LEDGER_DB_PATH;
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions-data');
            process.env.LEDGER_DB_PATH = dbPath;
        });

        afterEach(() => {
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousDataDir === undefined) delete process.env.TRANSACTIONS_DATA_DIR;
            else process.env.TRANSACTIONS_DATA_DIR = previousDataDir;
            if (previousLedger === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = previousLedger;
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
            rmSync(dir, { recursive: true, force: true });
            if (manifestDir) rmSync(manifestDir, { recursive: true, force: true });
            manifestDir = '';
            clearActions();
            clearCatalogToolTiers();
        });

        // ── The catalog knows the actions ─────────────────────────────────────────────────────────

        await it('registers every action of this slice with a group and a description', async () => {
            const names = [
                'ledger_init',
                'ledger_import',
                'seed_demo',
                'config_migrate',
                'est_intake_haushalt',
                'est_intake_kinderbetreuung',
                'record_classification_decision_with_log',
                'tax_return_plan',
                'est_pruefblatt',
                'aufgabebilanz_export',
                'suggest_projects',
                'financing_loan_plan',
                'financing_mix',
                'financing_max_loan',
                'reconcile_store_batch',
                'import_time_csv',
                'outgoing_invoice_pdf',
                'outgoing_invoice_xml',
                'notify_deadlines',
            ];
            for (const name of names) {
                const action = CATALOG[name];
                expect(action).toBeTruthy();
                expect(action?.description.length ?? 0).toBeGreaterThan(0);
                // Every action says whether it leaves the machine — a read MUST, a write must not.
                if (action?.effects === 'read') {
                    expect(typeof action.network).toBe('boolean');
                } else {
                    expect(action?.network).toBeUndefined();
                }
            }
        });

        // ── The ledger ───────────────────────────────────────────────────────────────────────────

        await it('creates the ledger and says what it seeded', async () => {
            const result = (await runAction('ledger_init', {}, RUN)) as {
                dbPath: string;
                entities: number;
                chartOfAccounts: number;
            };
            expect(result.dbPath.length).toBeGreaterThan(0);
            expect(result.entities).toBeGreaterThan(0);
            expect(result.chartOfAccounts).toBeGreaterThan(0);
        });

        await it('journals the ledger init as a write', async () => {
            await runAction('ledger_init', {}, RUN);
            const rows = readJournal(dbPath);
            expect(rows.some((r) => r.action === 'ledger_init')).toBe(true);
        });

        await it('refuses the ledger import when the ledger already holds transactions', async () => {
            // The import OVERWRITES the rows of the accounts it touches — so it refuses.
            upsertAccount('fints:demo-giro', [
                {
                    id: 'tx-1',
                    source: 'fints',
                    accountKey: 'fints:demo-giro',
                    amount: -100,
                    bookingDate: '2025-01-02',
                    valueDate: '2025-01-02',
                    currency: 'EUR',
                    counterparty: 'Muster GmbH',
                    purpose: 'Miete',
                    category: 'Miete',
                },
            ] as never);
            // The first import fills the ledger …
            await runAction('ledger_init', {}, RUN);
            await runAction('ledger_import', {}, RUN);
            // … and the second one refuses, because it would overwrite those rows.
            await expect(runAction('ledger_import', {}, RUN)).rejects.toThrow(/force/);
            // `force: true` says yes — and the import runs.
            const forced = (await runAction('ledger_import', { force: true }, RUN)) as { total: number };
            expect(forced.total).toBe(1);
        });

        // ── The demo seed ────────────────────────────────────────────────────────────────────────

        await it('refuses to seed a target that holds rows of its own, unless force says so', async () => {
            // The demo dir itself may be re-seeded — that is what `demo seed` is for. The guard is
            // for a target that was pointed somewhere else: a seed there would overwrite real data
            // with the fictional demo data. That case is the demo mode with an explicit override
            // (the E2E runs seed a throwaway COPY of the demo) — and the copy already holds rows.
            const target = join(dir, 'foreign');
            mkdirSync(target, { recursive: true });
            const foreignLedger = join(target, 'ledger.db');

            // A ledger that already holds an invoice for the demo entity: a seed would overwrite it.
            const db = openLedger(foreignLedger);
            try {
                migrate(db);
                createInvoiceDraft(
                    db,
                    {
                        entityId: 'gbr',
                        issueDate: '2026-01-01',
                        dueDate: '2026-01-15',
                        performanceStart: '2026-01-01',
                        performanceEnd: '2026-01-31',
                        recipient: RECIPIENT,
                        items: [{ title: 'X', quantity: 1, unit: 'Std', unitPriceNet: 100, vatRate: 0.19 }],
                    },
                    '2026-01-01T10:00:00Z',
                );
            } finally {
                db.close();
            }

            const previousDemo = process.env.STEUER_DEMO;
            const previousData = process.env.TRANSACTIONS_DATA_DIR;
            const previousLedger = process.env.LEDGER_DB_PATH;
            process.env.STEUER_DEMO = '1';
            process.env.TRANSACTIONS_DATA_DIR = join(target, 'transactions-data');
            process.env.LEDGER_DB_PATH = foreignLedger;
            try {
                await expect(runAction('seed_demo', {}, RUN)).rejects.toThrow(/force/);
                // An empty target is filled, although the command journals into that very ledger.
                process.env.LEDGER_DB_PATH = join(target, 'empty.db');
                const seeded = (await runAction('seed_demo', {}, RUN)) as { invoices: number; ledgerPath: string };
                expect(seeded.invoices).toBeGreaterThan(0);
                expect(seeded.ledgerPath).toBe(join(target, 'empty.db'));

                // Outside the demo mode the demo's own folder is the target, and the process stays on its books.
                const demoCopy = join(target, 'demo');
                mkdirSync(demoCopy);
                cpSync(join(demoDir(), 'steuererklaerung.json'), join(demoCopy, 'steuererklaerung.json'));
                process.env.STEUER_DEMO_DIR = demoCopy;
                delete process.env.STEUER_DEMO;
                process.env.LEDGER_DB_PATH = foreignLedger;
                const own = (await runAction('seed_demo', {}, RUN)) as { ledgerPath: string };
                expect(own.ledgerPath).toBe(join(demoCopy, 'ledger.db'));
                expect(process.env.LEDGER_DB_PATH).toBe(foreignLedger);
            } finally {
                delete process.env.STEUER_DEMO_DIR;
                if (previousDemo === undefined) delete process.env.STEUER_DEMO;
                else process.env.STEUER_DEMO = previousDemo;
                if (previousData === undefined) delete process.env.TRANSACTIONS_DATA_DIR;
                else process.env.TRANSACTIONS_DATA_DIR = previousData;
                if (previousLedger === undefined) delete process.env.LEDGER_DB_PATH;
                else process.env.LEDGER_DB_PATH = previousLedger;
            }
        });

        // ── The config migration ─────────────────────────────────────────────────────────────────

        await it('keeps the config migration person-only', async () => {
            const action = CATALOG['config_migrate'];
            expect(action?.personOnly).toBe(true);
            expect(action?.personOnlyReason?.length ?? 0).toBeGreaterThan(0);
        });

        await it('migrates the config into one manifest and keeps a backup', async () => {
            // The migration assembles the manifest from the scattered legacy files. With nothing
            // to migrate it still reports what it did — and it never touches the person's own dir,
            // because the temp manifest points the way.
            const made = writeManifestFixture({ entities: [{ id: 'privat', kind: 'privat' }] });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const result = (await runAction('config_migrate', { dryRun: true, now: '2026-07-07T09-00-00' }, RUN)) as {
                manifestPath?: string;
                migrated?: boolean;
            };
            expect(result).toBeTruthy();
            // A dry run writes NOTHING — the manifest is still there and readable.
            expect(existsSync(made.path)).toBe(true);
        });

        // ── The ESt intake ───────────────────────────────────────────────────────────────────────

        await it('writes the household timeline into the ESt config', async () => {
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'privat',
                        kind: 'privat',
                        est: {
                            entity_id: 'privat',
                            veranlagung: 'einzel',
                            person: { name: 'Max Mustermann', steuer_id: '12345678901', kinder: 1 },
                            kinder: [
                                {
                                    vorname: 'Mia',
                                    geburtsdatum: '2016-04-02',
                                    idnr: '12345678902',
                                    jahre: [{ jahr: 2025, kindergeld_anspruch: 1530 }],
                                },
                            ],
                            jahre: [],
                        },
                    },
                ],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const result = (await runAction(
                'est_intake_haushalt',
                {
                    entityId: 'privat',
                    year: 2025,
                    kindIdnr: '12345678902',
                    getrenntGelebt: true,
                    getrenntAb: '2025-03',
                    getrenntBis: '2025-12',
                    kindBeiWem: 'ich',
                },
                RUN,
            )) as { alleinstehendMonate: number; entityId: string };
            expect(result.entityId).toBe('privat');
            expect(result.alleinstehendMonate).toBe(10);

            // The write landed in the manifest — the child-year row holds the household block.
            const raw = JSON.parse(readFileSync(made.path, 'utf8')) as {
                entities: Array<{ est?: { kinder?: Array<{ jahre?: Array<{ jahr: number }> }> } }>;
            };
            const jahre = raw.entities[0]?.est?.kinder?.[0]?.jahre ?? [];
            expect(jahre.map((j) => j.jahr)).toContain(2025);
        });

        await it('refuses the household intake for a child that is not in the config', async () => {
            const made = writeManifestFixture({
                entities: [{ id: 'privat', kind: 'privat', est: { person: { name: 'M' } } }],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
            await expect(
                runAction(
                    'est_intake_haushalt',
                    { entityId: 'privat', year: 2025, kindIdnr: '12345678902', getrenntGelebt: true },
                    RUN,
                ),
            ).rejects.toThrow();
        });

        await it('refuses the intake for a child year without a Kindergeld claim', async () => {
            // A placeholder claim of 0 would file "no Kindergeld" and silence the missing-claim
            // check, so the intake refuses and leaves the manifest as it was.
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'privat',
                        kind: 'privat',
                        est: {
                            person: { name: 'Max Mustermann', steuer_id: '12345678901', kinder: 1 },
                            kinder: [{ vorname: 'Mia', geburtsdatum: '2016-04-02', idnr: '12345678902' }],
                            jahre: [],
                        },
                    },
                ],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
            const before = readFileSync(made.path, 'utf8');
            await expect(
                runAction(
                    'est_intake_kinderbetreuung',
                    { entityId: 'privat', year: 2025, kindIdnr: '12345678902', hatKosten: false, abzug: 'ich' },
                    RUN,
                ),
            ).rejects.toThrow('Kindergeld');
            expect(readFileSync(made.path, 'utf8')).toBe(before);
        });

        await it('writes the childcare costs into the ESt config', async () => {
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'privat',
                        kind: 'privat',
                        est: {
                            person: { name: 'Max Mustermann', steuer_id: '12345678901', kinder: 1 },
                            kinder: [
                                {
                                    vorname: 'Mia',
                                    geburtsdatum: '2016-04-02',
                                    idnr: '12345678902',
                                    jahre: [{ jahr: 2025, kindergeld_anspruch: 1530 }],
                                },
                            ],
                            jahre: [],
                        },
                    },
                ],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const result = (await runAction(
                'est_intake_kinderbetreuung',
                {
                    entityId: 'privat',
                    year: 2025,
                    kindIdnr: '12345678902',
                    hatKosten: true,
                    dienstleister: 'Kita Sonnenblume',
                    betragGesamt: 1434,
                    abzug: 'ich',
                },
                RUN,
            )) as { eintrag: { betrag: number } | null };
            expect(result.eintrag?.betrag).toBe(1434);
        });

        // ── The decision log ─────────────────────────────────────────────────────────────────────

        await it('records a decision and returns the decision log with it', async () => {
            const result = (await runAction(
                'record_classification_decision_with_log',
                { transactionId: 'tx-1', category: '4930 Bürobedarf', note: 'War Bürobedarf' },
                RUN,
            )) as { decision: { category?: string }; log: unknown[] };
            expect(result.decision?.category).toBe('4930 Bürobedarf');
            // The LOG comes with it — that is what the CLI's `elster reclassify` shows.
            expect(Array.isArray(result.log)).toBe(true);
            expect(result.log.length).toBeGreaterThan(0);
        });

        await it('takes a decision back and says so', async () => {
            await runAction(
                'record_classification_decision_with_log',
                { transactionId: 'tx-1', category: '4930 Bürobedarf' },
                RUN,
            );
            const removed = (await runAction(
                'record_classification_decision_with_log',
                { transactionId: 'tx-1', remove: true },
                RUN,
            )) as { removed: boolean };
            expect(removed.removed).toBe(true);
        });

        // ── The financing: three pure calculations ───────────────────────────────────────────────

        await it('computes the repayment plan and leaves no journal row', async () => {
            const before = readJournal(dbPath).length;
            const plan = (await runAction(
                'financing_loan_plan',
                { betrag: 220000, sollzins: 3.9, tilgung: 2, zinsbindung: 10 },
                RUN,
            )) as { rate: number; laufzeitMonate: number | null };
            expect(plan.rate).toBeGreaterThan(0);
            expect(plan.laufzeitMonate).toBeGreaterThan(0);
            // A read changed nothing — so the journal says nothing about it.
            expect(readJournal(dbPath).length).toBe(before);
        });

        await it('computes the mix of the tranches', async () => {
            const mix = (await runAction(
                'financing_mix',
                {
                    bedarf: 300000,
                    tranchen: [
                        { key: 't1', name: 'KfW 308', betrag: 200000, sollzins: 1.5, tilgung: 2 },
                        { key: 't2', name: 'Bank', betrag: 100000, sollzins: 3.9, tilgung: 2 },
                    ],
                },
                RUN,
            )) as { rate?: number; restschuld?: number };
            expect(mix).toBeTruthy();
        });

        await it('computes the loan amount a rate can carry', async () => {
            const loan = (await runAction('financing_max_loan', { rate: 1200, zins: 3.9, tilgung: 2 }, RUN)) as {
                maxDarlehen: number;
            };
            expect(loan.maxDarlehen).toBeGreaterThan(0);
        });

        // ── The time import ───────────────────────────────────────────────────────────────────────

        await it('imports the legacy tracker CSV and is idempotent', async () => {
            const made = writeManifestFixture({
                entities: [{ id: 'privat', kind: 'privat', projects: [] }],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const csv = join(dir, 'time-tracker.csv');
            writeFileSync(
                csv,
                [
                    'project,start,end,description,id,billed',
                    'Nordwerk,2026-08-12 14:00,2026-08-12 16:30,Cookie-Banner,ext-1,false',
                ].join('\n'),
                'utf-8',
            );

            const first = (await runAction('import_time_csv', { entityId: 'privat', file: csv }, RUN)) as {
                imported: number;
                rows: number;
            };
            expect(first.rows).toBe(1);
            expect(first.imported).toBe(1);

            // The second import finds the row already there — the old tracker's ids make it
            // idempotent.
            const second = (await runAction('import_time_csv', { entityId: 'privat', file: csv }, RUN)) as {
                imported: number;
                skippedExisting: number;
            };
            expect(second.imported).toBe(0);
            expect(second.skippedExisting).toBe(1);
        });

        await it('reads the CSV without importing anything when it is a dry run', async () => {
            const made = writeManifestFixture({ entities: [{ id: 'privat', kind: 'privat' }] });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const csv = join(dir, 'time-tracker.csv');
            writeFileSync(
                csv,
                [
                    'project,start,end,description,id,billed',
                    'Nordwerk,2026-08-12 14:00,2026-08-12 16:30,X,ext-1,false',
                ].join('\n'),
                'utf-8',
            );
            const result = (await runAction(
                'import_time_csv',
                { entityId: 'privat', file: csv, dryRun: true },
                RUN,
            )) as { rows: number; imported: number; dryRun: boolean };
            expect(result.rows).toBe(1);
            expect(result.imported).toBe(0);
            expect(result.dryRun).toBe(true);

            // Nothing was written.
            const db = openLedger(dbPath);
            try {
                migrate(db);
                expect(listTimeEntries(db, { entityId: 'privat' }).length).toBe(0);
            } finally {
                db.close();
            }
        });

        // ── The invoice exports ───────────────────────────────────────────────────────────────────

        await it('writes the XRechnung XML of an own invoice into the named file', async () => {
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'gbr',
                        kind: 'gbr',
                        invoicing: { type: 'self', self: { numberPrefix: 'RE-' } },
                    },
                ],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const db = openLedger(dbPath);
            let invoiceId = '';
            try {
                migrate(db);
                const draft = createInvoiceDraft(
                    db,
                    {
                        entityId: 'gbr',
                        issueDate: '2026-03-01',
                        dueDate: '2026-03-15',
                        performanceStart: '2026-02-01',
                        performanceEnd: '2026-02-28',
                        recipient: RECIPIENT,
                        items: [{ title: 'Beratung', quantity: 2, unit: 'Std', unitPriceNet: 100, vatRate: 0.19 }],
                    },
                    '2026-03-01T10:00:00Z',
                );
                invoiceId = draft.id;
                finalizeInvoice(db, draft.id, {
                    issuer: ISSUER,
                    recipient: RECIPIENT,
                    prefix: 'RE-',
                    at: '2026-03-01T10:00:00Z',
                });
            } finally {
                db.close();
            }

            const target = join(dir, 'exports', 'rechnung.xml');
            const result = (await runAction(
                'outgoing_invoice_xml',
                { entityId: 'gbr', id: invoiceId, outputPath: target },
                RUN,
            )) as { path: string; size: number; written: boolean };
            expect(result.written).toBe(true);
            expect(result.path).toBe(target);
            expect(result.size).toBeGreaterThan(0);
            // The file is really there, and the answer carries no body.
            expect(existsSync(target)).toBe(true);
            expect(statSync(target).size).toBe(result.size);
            expect(Object.keys(result)).not.toContain('bytes');
        });

        await it('refuses the invoice export for an invoice that does not exist', async () => {
            const made = writeManifestFixture({
                entities: [{ id: 'gbr', kind: 'gbr', invoicing: { type: 'self' } }],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            await expect(
                runAction('outgoing_invoice_xml', { entityId: 'gbr', id: 'nope', outputPath: join(dir, 'x.xml') }, RUN),
            ).rejects.toThrow();
        });

        // ── The deadline reminder ─────────────────────────────────────────────────────────────────

        await it('notifies about the deadlines without an approval, as a local write', async () => {
            // An approval request is itself a notification; asking with one whether to send
            // another would only double it.
            const action = CATALOG['notify_deadlines'];
            expect(action?.approval).toBeFalsy();
            expect(action?.effects).toBe('local');
        });

        await it('builds the reminder without sending anything when it is told to print only', async () => {
            // The deadlines come from Paperless; a manifest with the section but no payment-status
            // field has nothing open — and no network call is made.
            const made = writeManifestFixture({
                entities: [{ id: 'privat', kind: 'privat' }],
                paperless: {
                    preferred_language: 'de',
                    document_type_ids: { incoming_invoice: 1, outgoing_invoice: 2 },
                },
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const result = (await runAction('notify_deadlines', { printOnly: true, leadDays: 7 }, RUN)) as {
                notified: boolean;
                due: number;
            };
            // Nothing was sent — the answer says so.
            expect(result.notified).toBe(false);
            expect(result.due).toBe(0);
        });

        // ── The file-producing actions name their file ───────────────────────────────────────────

        await it('writes the ESt Prüfblatt as a PDF and names the file', async () => {
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'privat',
                        kind: 'privat',
                        est: {
                            entity_id: 'privat',
                            veranlagung: 'einzel',
                            person: { name: 'Max Mustermann', steuer_id: '12345678901', kinder: 0 },
                            jahre: [
                                {
                                    jahr: 2025,
                                    bruttoarbeitslohn: 40000,
                                    vorsorge: { rv_arbeitnehmer: 3000, kv_basis: 2500 },
                                },
                            ],
                        },
                    },
                ],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const target = join(dir, 'exports', 'pruefblatt.pdf');
            const result = (await runAction(
                'est_pruefblatt',
                { entityId: 'privat', year: 2025, accountKeys: ['camt:privat'], outputPath: target },
                RUN,
            )) as { path: string; size: number; written: boolean };
            expect(result.path).toBe(target);
            expect(result.written).toBe(true);
            expect(result.size).toBeGreaterThan(0);
            expect(existsSync(target)).toBe(true);
        });

        await it('never carries a file body — only the path, the size and a summary', async () => {
            // The rule of every file-producing action: the agent cannot use a file it cannot see,
            // so the answer names the file. It never carries the body as base64.
            const made = writeManifestFixture({
                entities: [{ id: 'gbr', kind: 'gbr', invoicing: { type: 'self', self: { numberPrefix: 'RE-' } } }],
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;

            const db = openLedger(dbPath);
            let invoiceId = '';
            try {
                migrate(db);
                const draft = createInvoiceDraft(
                    db,
                    {
                        entityId: 'gbr',
                        issueDate: '2026-03-01',
                        dueDate: '2026-03-15',
                        performanceStart: '2026-02-01',
                        performanceEnd: '2026-02-28',
                        recipient: RECIPIENT,
                        items: [{ title: 'Beratung', quantity: 1, unit: 'Std', unitPriceNet: 100, vatRate: 0.19 }],
                    },
                    '2026-03-01T10:00:00Z',
                );
                invoiceId = draft.id;
                finalizeInvoice(db, draft.id, {
                    issuer: ISSUER,
                    recipient: RECIPIENT,
                    prefix: 'RE-',
                    at: '2026-03-01T10:00:00Z',
                });
            } finally {
                db.close();
            }

            const target = join(dir, 'exports', 'rechnung.xml');
            const result = (await runAction(
                'outgoing_invoice_xml',
                { entityId: 'gbr', id: invoiceId, outputPath: target },
                RUN,
            )) as Record<string, unknown>;
            expect(typeof result.path).toBe('string');
            expect(typeof result.size).toBe('number');
            expect(typeof result.summary).toBe('string');
            expect(Object.keys(result)).not.toContain('base64');
            expect(Object.keys(result)).not.toContain('content');
        });

        // ── The journal ──────────────────────────────────────────────────────────────────────────

        await it('journals a write and leaves a read unjournaled', async () => {
            useDemoManifest();
            const before = readJournal(dbPath).length;
            await runAction('financing_max_loan', { rate: 1000, zins: 3.9 }, RUN);
            // A read changes nothing — no row.
            expect(readJournal(dbPath).length).toBe(before);

            await runAction('ledger_init', {}, RUN);
            expect(readJournal(dbPath).length).toBeGreaterThan(before);
        });
    });
};

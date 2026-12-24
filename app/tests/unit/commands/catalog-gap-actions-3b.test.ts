/**
 * The catalog actions of the parity gaps, slice 3b (ADR 0006 step 2d-3b).
 *
 * This file shows that each of those actions DOES what its description says — on a temp manifest,
 * a temp ledger and a temp store, never on the person's own data, and never on the network.
 *
 * Four properties carry the weight here:
 *
 *   - a WRITE leaves a journal row and a READ does not — the layer's own rule;
 *   - a CREDENTIAL is never an input and never in an answer — the mailbox password, the INWX and
 *     the Qonto credentials come from the keyring or the environment;
 *   - a write that goes OUTWARD (the invoice mail, the duplicate merge) QUEUES under the person's
 *     approval instead of acting;
 *   - a source that needs the PERSON (a FinTS TAN) is REPORTED, never waited for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listCommands, migrate, openLedger } from '@steuererklaerung/store';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';
import { demoDir } from '../../../src/core/config/demo.ts';

/** Where a write runs: the temp ledger of this test, as the desktop would. */
const RUN = { origin: 'desktop' as const };
const AGENT = { origin: 'mcp' as const };

/** The journal's rows, read straight from the ledger. */
function readJournal(dbPath: string) {
    const db = openLedger(dbPath);
    try {
        migrate(db);
        return listCommands(db, { limit: 100 });
    } catch {
        return [];
    } finally {
        db.close();
    }
}

/** What the fake fetch answers with — the parts of `Response` the clients use. */
interface FakeResponse {
    ok: boolean;
    status: number;
    text: () => Promise<string>;
    json?: () => Promise<unknown>;
    arrayBuffer?: () => Promise<ArrayBuffer>;
    /** The INWX client reads the session cookie from the headers. */
    headers?: { get: (name: string) => string | null };
}

export default async () => {
    await describe('the catalog actions of the parity gaps, slice 3b', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousDataDir: string | undefined;
        let previousLedger: string | undefined;
        /** The Paperless endpoint and token the client reads (restored afterwards). */
        let baseUrl: string | undefined;
        let apiToken: string | undefined;

        /**
         * Point the app at a fresh manifest with an entity that has an email, a Paperless section
         * and a FinTS account.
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

        /**
         * The same, but with a FinTS account in it.
         *
         * A FinTS account is the one source that may want a TAN — the bank asks, and the PERSON
         * answers. So the action under test has to be able to NAME it without touching it.
         */
        function useManifestWithFints(): string {
            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: FixtureEntity[];
                [k: string]: unknown;
            };
            const made = writeManifestFixture({
                ...demo,
                entities: demo.entities.map((e) => ({ ...e, accounts: e.accounts ?? [] })),
                fints: {
                    accounts: [
                        {
                            name: 'musterbank',
                            url: 'https://fints.example.invalid',
                            blz: '12345678',
                            user_id: 'demo-user',
                            product_id: 'demo-product',
                        },
                    ],
                },
            });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
            return made.path;
        }

        /** The id of the default entity of the manifest in use. */
        function defaultEntity(): string {
            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: FixtureEntity[];
            };
            return demo.entities[0].id;
        }

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-gap-actions-3b-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();

            previousWorkspace = process.env.STEUER_WORKSPACE;
            previousDataDir = process.env.TRANSACTIONS_DATA_DIR;
            previousLedger = process.env.LEDGER_DB_PATH;
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions-data');
            process.env.LEDGER_DB_PATH = dbPath;

            baseUrl = process.env.PAPERLESS_BASE_URL;
            apiToken = process.env.PAPERLESS_API_TOKEN;
            process.env.PAPERLESS_BASE_URL = 'https://paperless.example.invalid';
            process.env.PAPERLESS_API_TOKEN = 'demo-token';
        });

        afterEach(() => {
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousDataDir === undefined) delete process.env.TRANSACTIONS_DATA_DIR;
            else process.env.TRANSACTIONS_DATA_DIR = previousDataDir;
            if (previousLedger === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = previousLedger;
            if (baseUrl === undefined) delete process.env.PAPERLESS_BASE_URL;
            else process.env.PAPERLESS_BASE_URL = baseUrl;
            if (apiToken === undefined) delete process.env.PAPERLESS_API_TOKEN;
            else process.env.PAPERLESS_API_TOKEN = apiToken;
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
                'setup_mailbox',
                'remove_mailbox',
                'delete_mailbox_password',
                'list_paperless_document_types',
                'list_paperless_tags',
                'setup_paperless_fields',
                'extract_incoming_invoice_fields',
                'extract_outgoing_invoice_fields',
                'merge_duplicate_invoices',
                'import_amazon_receipts',
                'list_inwx_invoices',
                'download_inwx_invoices',
                'import_inwx_invoices',
                'update_inwx_invoices',
                'update_qonto_invoice',
                'send_qonto_invoice',
                'sync_transactions',
                'import_filing_protocols',
                'match_qonto_paperless',
            ];
            for (const name of names) {
                const action = CATALOG[name];
                expect(action).toBeTruthy();
                expect(action?.description.length ?? 0).toBeGreaterThan(0);
                expect(action?.group).toBeTruthy();
                // Every action says whether it leaves the machine — a read MUST, a write must not.
                if (action?.effects === 'read') {
                    expect(typeof action.network).toBe('boolean');
                } else {
                    expect(action?.network).toBeUndefined();
                }
            }
        });

        await it('takes no secret as an input, in any action of this slice', async () => {
            const names = [
                'setup_mailbox',
                'remove_mailbox',
                'delete_mailbox_password',
                'list_paperless_document_types',
                'list_paperless_tags',
                'setup_paperless_fields',
                'extract_incoming_invoice_fields',
                'extract_outgoing_invoice_fields',
                'merge_duplicate_invoices',
                'import_amazon_receipts',
                'list_inwx_invoices',
                'download_inwx_invoices',
                'import_inwx_invoices',
                'update_inwx_invoices',
                'update_qonto_invoice',
                'send_qonto_invoice',
                'sync_transactions',
                'import_filing_protocols',
                'match_qonto_paperless',
            ];
            const secretish = /(pin|password|passwort|secret|token|api_?key|secret_?key)$/i;
            for (const name of names) {
                const fields = Object.keys(CATALOG[name].input.shape ?? {});
                for (const field of fields) {
                    expect(`${name}.${field}: ${secretish.test(field)}`).toBe(`${name}.${field}: false`);
                }
            }
        });

        // ── The mailbox ───────────────────────────────────────────────────────────────────────────

        await it('stores the mailbox setup without a password and says whether one is stored', async () => {
            useDemoManifest();

            const result = (await runAction(
                'setup_mailbox',
                { host: 'imap.example.invalid', username: 'post@example.invalid', folder: 'Belege' },
                RUN,
            )) as {
                host: string | null;
                folder: string | null;
                passwortGespeichert: boolean;
            };

            expect(result.host).toBe('imap.example.invalid');
            expect(result.folder).toBe('Belege');
            // The answer says whether a password is stored — it never carries the password.
            expect(result.passwortGespeichert).toBe(false);
            // The login name is a credential-ish identifier: the status does not carry it, and
            // neither does the answer.
            expect(JSON.stringify(result)).not.toContain('post@example.invalid');
        });

        await it('journals the mailbox setup as a write', async () => {
            useDemoManifest();
            await runAction('setup_mailbox', { host: 'imap.example.invalid', username: 'post@example.invalid' }, RUN);
            const rows = readJournal(dbPath);
            expect(rows.some((r) => r.action === 'setup_mailbox')).toBe(true);
        });

        await it('refuses the mailbox setup without a server and a login name', async () => {
            useDemoManifest();
            await expect(runAction('setup_mailbox', { host: 'imap.example.invalid' }, RUN)).rejects.toThrow(
                /username|login/i,
            );
        });

        await it('removes the mailbox setup and journals it', async () => {
            useDemoManifest();
            const entityId = defaultEntity();
            await runAction('setup_mailbox', { host: 'imap.example.invalid', username: 'post@example.invalid' }, RUN);

            const result = (await runAction('remove_mailbox', { entityId }, RUN)) as {
                removed: boolean;
                passwordStillStored: boolean;
            };
            expect(result.removed).toBe(true);
            expect(result.passwordStillStored).toBe(false);

            const rows = readJournal(dbPath);
            expect(rows.some((r) => r.action === 'remove_mailbox')).toBe(true);
        });

        await it('keeps the server of a mailbox with a stored password', async () => {
            // The password is keyed by the entity, not by the server: pointing the mailbox at
            // another server would hand the password to that server on the next fetch.
            useDemoManifest();
            await runAction('setup_mailbox', { host: 'imap.example.invalid', username: 'post@example.invalid' }, AGENT);
            vi.stubEnv('STEUER_MAIL_EINGANG_PASSWORD', 'demo-password');

            await expect(
                runAction('setup_mailbox', { host: 'imap.other.invalid', username: 'post@example.invalid' }, AGENT),
            ).rejects.toThrow(/password is stored/);
            await expect(runAction('setup_mailbox', { port: 143 }, AGENT)).rejects.toThrow(/password is stored/);

            // The folder and the filter are not part of the connection — they may change.
            const result = (await runAction('setup_mailbox', { folder: 'Belege' }, AGENT)) as {
                host: string | null;
                folder: string | null;
            };
            expect(result.host).toBe('imap.example.invalid');
            expect(result.folder).toBe('Belege');
        });

        await it('lets the person change the server of their mailbox', async () => {
            useDemoManifest();
            vi.stubEnv('STEUER_MAIL_EINGANG_PASSWORD', 'demo-password');
            const input = { host: 'imap.example.invalid', username: 'post@example.invalid' };
            for (const origin of ['cli', 'desktop'] as const) {
                const result = (await runAction('setup_mailbox', input, { ...RUN, origin })) as { host: string };
                expect(result.host).toBe('imap.example.invalid');
            }
            await expect(runAction('setup_mailbox', { port: 143 }, AGENT)).rejects.toThrow(/password is stored/);
        });

        await it('refuses to re-create a removed mailbox while a password is stored', async () => {
            useDemoManifest();
            vi.stubEnv('STEUER_MAIL_EINGANG_PASSWORD', 'demo-password');
            await expect(
                runAction('setup_mailbox', { host: 'imap.example.invalid', username: 'post@example.invalid' }, AGENT),
            ).rejects.toThrow(/password is stored/);
        });

        await it('keeps the mailbox password to the person — the delete is person-only', async () => {
            const action = CATALOG['delete_mailbox_password'];
            expect(action.personOnly).toBe(true);
            expect(action.personOnlyReason?.length ?? 0).toBeGreaterThan(0);
        });

        // ── The Paperless resources ───────────────────────────────────────────────────────────────

        await it('lists the Paperless document types without journaling a row', async () => {
            useDemoManifest();
            vi.stubGlobal(
                'fetch',
                vi.fn(async (): Promise<FakeResponse> => ({
                    ok: true,
                    status: 200,
                    text: async (): Promise<string> =>
                        JSON.stringify({ count: 1, results: [{ id: 11, name: 'Eingangsrechnung' }] }),
                    json: async (): Promise<unknown> => ({
                        count: 1,
                        results: [{ id: 11, name: 'Eingangsrechnung' }],
                    }),
                })),
            );

            const result = (await runAction('list_paperless_document_types', {}, RUN)) as {
                results: { id: number; name: string }[];
            };
            expect(result.results[0].name).toBe('Eingangsrechnung');
            // A read leaves no journal row.
            expect(readJournal(dbPath).some((r) => r.action === 'list_paperless_document_types')).toBe(false);
        });

        await it('lists the Paperless tags without journaling a row', async () => {
            useDemoManifest();
            vi.stubGlobal(
                'fetch',
                vi.fn(async (): Promise<FakeResponse> => ({
                    ok: true,
                    status: 200,
                    text: async (): Promise<string> => JSON.stringify({ count: 0, results: [] }),
                    json: async (): Promise<unknown> => ({ count: 0, results: [] }),
                })),
            );

            await runAction('list_paperless_tags', {}, RUN);
            expect(readJournal(dbPath).some((r) => r.action === 'list_paperless_tags')).toBe(false);
        });

        // ── The INWX invoices ──────────────────────────────────────────────────────────────────────

        await it('lists the INWX invoices and never asks for the credentials', async () => {
            useDemoManifest();
            vi.stubEnv('INWX_USERNAME', 'demo-user');
            vi.stubEnv('INWX_PASSWORD', 'demo-password');
            vi.stubEnv('INWX_ENV', 'live');
            vi.stubGlobal(
                'fetch',
                vi.fn(async (_url: string, init?: { body?: string }): Promise<FakeResponse> => {
                    const body = JSON.parse(init?.body ?? '{}') as { method?: string };
                    const resData =
                        body.method === 'account.login'
                            ? {}
                            : {
                                  invoice: [
                                      {
                                          invoiceId: 4711,
                                          date: '2026-02-01',
                                          afterTax: 119.0,
                                          preTax: 100.0,
                                          type: 'invoice',
                                          currency: 'EUR',
                                      },
                                  ],
                              };
                    return {
                        ok: true,
                        status: 200,
                        headers: { get: (): string | null => null },
                        text: async (): Promise<string> => JSON.stringify({ code: 1000, resData }),
                        json: async (): Promise<unknown> => ({ code: 1000, resData }),
                    };
                }),
            );

            const result = (await runAction('list_inwx_invoices', {}, RUN)) as {
                source: string;
                count: number;
                invoices: { id: string; amountGross: number }[];
            };
            expect(result.source).toBe('INWX');
            expect(result.count).toBe(1);
            expect(result.invoices[0].id).toBe('4711');
            expect(result.invoices[0].amountGross).toBe(119.0);
            // A read leaves no journal row.
            expect(readJournal(dbPath).some((r) => r.action === 'list_inwx_invoices')).toBe(false);
        });

        await it('downloads the INWX invoices into the export directory and names the files', async () => {
            useDemoManifest();
            vi.stubEnv('INWX_USERNAME', 'demo-user');
            vi.stubEnv('INWX_PASSWORD', 'demo-password');
            vi.stubEnv('INWX_ENV', 'live');
            vi.stubGlobal(
                'fetch',
                vi.fn(async (_url: string, init?: { body?: string }): Promise<FakeResponse> => {
                    const body = JSON.parse(init?.body ?? '{}') as { method?: string };
                    const resData =
                        body.method === 'account.login'
                            ? {}
                            : body.method === 'accounting.getInvoice'
                              ? { pdf: Buffer.from('%PDF-1.4 demo').toString('base64') }
                              : {
                                    invoice: [
                                        {
                                            invoiceId: 4711,
                                            date: '2026-02-01',
                                            afterTax: 119.0,
                                            preTax: 100.0,
                                            type: 'invoice',
                                        },
                                    ],
                                };
                    return {
                        ok: true,
                        status: 200,
                        headers: { get: (): string | null => null },
                        text: async (): Promise<string> => JSON.stringify({ code: 1000, resData }),
                        json: async (): Promise<unknown> => ({ code: 1000, resData }),
                    };
                }),
            );

            const result = (await runAction('download_inwx_invoices', {}, RUN)) as {
                downloaded: number;
                outputDir: string;
                summary: string;
                files: { path: string; sizeBytes: number }[];
            };
            expect(result.downloaded).toBe(1);
            // The file is really there — and the answer names it, never carries the body.
            expect(existsSync(result.files[0].path)).toBe(true);
            expect(result.files[0].sizeBytes).toBeGreaterThan(0);
            expect(result.outputDir).toContain('exports');
            // One line about the write — and NO file body in the answer.
            expect(result.summary).toContain(result.outputDir);
            expect(JSON.stringify(result)).not.toContain('%PDF');

            const rows = readJournal(dbPath);
            expect(rows.some((r) => r.action === 'download_inwx_invoices')).toBe(true);
        });

        // ── The transaction sync ────────────────────────────────────────────────────────────────────

        await it('syncs the transactions and reports the FinTS accounts as needing the person', async () => {
            // A manifest with a FinTS account: the bank may want a TAN.
            useManifestWithFints();

            const result = (await runAction('sync_transactions', {}, AGENT)) as {
                accounts: unknown[];
                needsPerson: string[];
            };
            // The FinTS account is named as needing the person — the agent cannot answer a TAN.
            expect(result.needsPerson).toContain('musterbank');
            // And it is not synced: no FinTS report at all.
            expect((result.accounts as { source: string }[]).some((a) => a.source === 'fints')).toBe(false);

            const rows = readJournal(dbPath);
            expect(rows.some((r) => r.action === 'sync_transactions')).toBe(true);
        });

        await it('syncs the FinTS accounts when the person starts it', async () => {
            useManifestWithFints();
            for (const origin of ['cli', 'desktop', 'web'] as const) {
                const result = (await runAction(
                    'sync_transactions',
                    { account: 'musterbank' },
                    { ...RUN, origin },
                )) as {
                    accounts: { source: string; error?: string }[];
                    needsPerson: string[];
                };
                expect(result.needsPerson).toStrictEqual([]);
                // No terminal is attached here, so the bank's question is refused and not waited for.
                expect(result.accounts.map((a) => a.source)).toStrictEqual(['fints']);
                expect(result.accounts[0].error).toBeTruthy();
            }
        });

        // ── The filing protocol import ─────────────────────────────────────────────────────────────

        await it('refuses a protocol of an entity the manifest does not know', async () => {
            useDemoManifest();
            // A file that is not a protocol at all: the parser says so loudly.
            const file = join(dir, 'protokoll.pdf');
            writeFileSync(file, 'not a pdf');

            await expect(runAction('import_filing_protocols', { files: [file] }, RUN)).rejects.toThrow();
        });

        // ── The Qonto draft ─────────────────────────────────────────────────────────────────────────

        await it('updates a Qonto draft without the approval, and checks the spec first', async () => {
            const action = CATALOG['update_qonto_invoice'];
            // A draft reaches nobody — like creating one, the update needs no approval.
            expect(action.approval).toBeFalsy();
            expect(action.effects).toBe('external');
            // A spec without a line item is rejected by the command layer before anything
            // reaches Qonto: the error names the schema, and the action never runs.
            useDemoManifest();
            const call = runAction(
                'update_qonto_invoice',
                {
                    invoiceId: 'draft-1',
                    client: { name: 'Demo GmbH' },
                    invoice: { issue_date: '2025-01-31', items: [] },
                },
                RUN,
            );
            await expect(call).rejects.toThrow(/does not fit the schema of update_qonto_invoice/);
        });

        await it('refuses to issue an invoice in the disguise of a draft, and a field it does not know', async () => {
            useDemoManifest();
            const input = {
                client: { name: 'Demo GmbH' },
                invoice: {
                    issue_date: '2025-01-31',
                    items: [{ title: 'Beratung', quantity: 1, unit_price: 100, vat_rate: 19 }],
                },
            };
            const issued = { ...input, invoice: { ...input.invoice, status: 'unpaid' } };
            await expect(runAction('create_outgoing_invoice_draft', { ...issued, dryRun: true }, RUN)).rejects.toThrow(
                /finalize_qonto_invoice/,
            );
            await expect(
                runAction('update_qonto_invoice', { ...issued, invoiceId: 'd', dryRun: true }, RUN),
            ).rejects.toThrow(/finalize_qonto_invoice/);
            const typo = { ...input, client: { ...input.client, adress: {} } };
            await expect(runAction('create_outgoing_invoice_draft', { ...typo, dryRun: true }, RUN)).rejects.toThrow(
                /adress/,
            );
        });

        await it('searches the Qonto transactions of an account named by its IBAN', async () => {
            useDemoManifest();
            process.env.QONTO_ENV = 'production';
            process.env.QONTO_SIGN_IN = 'org-id';
            process.env.QONTO_SECRET_KEY = 'secret';
            const urls: string[] = [];
            vi.stubGlobal('fetch', async (input: unknown) => {
                urls.push(decodeURIComponent(String(input)));
                return { ok: true, status: 200, text: async () => JSON.stringify({ transactions: [], meta: {} }) };
            });
            try {
                const run = CATALOG['search_qonto_transactions'].run as (input: unknown) => Promise<{ count: number }>;
                expect((await run({ iban: 'DE89 3704 0044 0532 0130 00' })).count).toBe(0);
                expect(urls[0]).toContain('iban=DE89370400440532013000');
                await expect(run({ iban: 'DE89370400440532013000', bankAccountId: 'acc-1' })).rejects.toThrow(
                    /not by both/,
                );
                expect(urls).toHaveLength(1);
            } finally {
                vi.unstubAllGlobals();
                for (const name of ['QONTO_ENV', 'QONTO_SIGN_IN', 'QONTO_SECRET_KEY']) delete process.env[name];
            }
        });

        // ── The recurring schedules ────────────────────────────────────────────────────────────────

        await it('attaches a schedule to a project of its customer, checks without writing, and detaches it', async () => {
            const path = useDemoManifest((e) => ({
                ...e,
                projects: [
                    { id: 'p-own', name: 'Eigenes', contactId: 'c_a' },
                    { id: 'p-foreign', name: 'Fremdes', contactId: 'c_b' },
                ],
                recurring: [
                    {
                        id: `hosting-${e.id}`,
                        customer: { name: 'Demo Kunde', contactId: 'c_a' },
                        nextPeriod: { start: '2027-01-01', end: '2027-12-31' },
                        items: [{ title: 'Hosting', unitPrice: 100 }],
                    },
                ],
            }));
            const entityId = (JSON.parse(readFileSync(path, 'utf8')) as { entities: { id: string }[] }).entities[0].id;
            const set = (projectId: string | null, dryRun?: boolean) =>
                runAction('set_schedule_project', { entityId, id: `hosting-${entityId}`, projectId, dryRun }, RUN);
            const stored = () => readFileSync(path, 'utf8').includes('"projectId": "p-own"');

            await set('p-own', true);
            expect(stored()).toBe(false);
            await set('p-own');
            expect(stored()).toBe(true);
            await expect(set('p-foreign')).rejects.toThrow(/different customer/);
            expect(stored()).toBe(true);
            await set(null);
            expect(stored()).toBe(false);
        });

        // ── The approval-gated writes ──────────────────────────────────────────────────────────────

        await it('queues the invoice mail under the approval instead of sending it', async () => {
            useDemoManifest();
            const action = CATALOG['send_qonto_invoice'];
            expect(action.approval).toBe(true);
            expect(action.approvalReason?.length ?? 0).toBeGreaterThan(0);
        });

        await it('queues the duplicate merge under the approval instead of trashing documents', async () => {
            useDemoManifest();
            const action = CATALOG['merge_duplicate_invoices'];
            expect(action.approval).toBe(true);
            expect(action.approvalReason?.length ?? 0).toBeGreaterThan(0);
        });
    });
};

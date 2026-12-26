/**
 * The catalog's read actions, part 2 (ADR 0006 step 2d, slice 2).
 *
 * The first read module (`catalog-reads.test.ts`) holds the REPORTS. This one holds the reads
 * the CLI offered beside them, and the two properties that make a read trustworthy:
 *
 *   - a read returns DATA and leaves NO journal row — it changed nothing;
 *   - a read says with its own `network` flag whether it leaves the machine, and the MCP layer
 *     DERIVES the `openWorldHint` annotation from it — never a hand-kept second list.
 *
 * And the secret rule for reads: a read whose ANSWER may carry a credential must not be exposed.
 * Two of the reads here could carry one — the Paperless mail accounts (the IMAP password) and
 * the configuration (tokens, PINs) — and both are made SAFE instead of being exempted: the
 * password is stripped, the config is redacted.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data, and nothing reaches
 * the network: the Paperless back-end is faked with a stubbed `fetch`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { ledgerDbPath, listCommands, migrate, openLedger, upsertAccount } from '@steuererklaerung/store';
import type { UnifiedTransaction } from '@steuererklaerung/store';

import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';
import { demoDir } from '../../../src/core/config/demo.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { describeMcpTools, createMcpServerWithTools } from '../../../src/frontends/mcp/server.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';

/** The demo manifest of the app — a schema-valid fixture with both a private and a business entity. */
const DEMO_MANIFEST = join(demoDir(), 'steuererklaerung.json');

/** Where a read runs: the temp ledger of this test, as the desktop would. */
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

/** A demo transaction for the temp store. */
function tx(over: Partial<UnifiedTransaction> & { id: string; accountKey: string }): UnifiedTransaction {
    return {
        source: 'fints',
        bookingDate: '2025-03-01',
        valueDate: '2025-03-01',
        amount: -100,
        currency: 'EUR',
        counterparty: 'Muster GmbH',
        purpose: 'Miete',
        category: 'Miete',
        ...over,
    } as UnifiedTransaction;
}

/** The MCP tool list of the real server, by name. */
function mcpTools() {
    return describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext).flatMap((group) => group.tools);
}

export default async () => {
    await describe('catalog reads, part 2', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let manifestPath = '';
        let previousWorkspace: string | undefined;
        let previousAssistant: string | undefined;
        let previousAutonomy: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-reads-2-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();

            const demo = JSON.parse(readFileSync(DEMO_MANIFEST, 'utf8')) as {
                entities: FixtureEntity[];
                [k: string]: unknown;
            };
            const privateEntity = demo.entities.find((e) => e.id === 'privat');
            const businessEntity = demo.entities.find((e) => e.id === 'gbr');
            if (!privateEntity || !businessEntity) throw new Error('Die Demo hat nicht beide Entitäten.');

            const made = writeManifestFixture({
                ...demo,
                entities: [
                    { ...privateEntity, accounts: ['fints:demo-giro'] },
                    { ...businessEntity, accounts: ['qonto:demo-fw-geschaeft'] },
                ],
                app: { mcp: { enabled: true, allowWrite: true } },
            });
            manifestDir = made.dir;
            manifestPath = made.path;
            previousWorkspace = process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = made.path;
            previousAssistant = process.env.STEUER_ASSISTANT;
            previousAutonomy = process.env.STEUER_ASSISTANT_AUTONOMY;
            delete process.env.STEUER_ASSISTANT;
            delete process.env.STEUER_ASSISTANT_AUTONOMY;

            upsertAccount('fints:demo-giro', [
                tx({
                    id: 'demo-giro-1',
                    accountKey: 'fints:demo-giro',
                    amount: 3000,
                    bookingDate: '2025-01-31',
                    purpose: 'Gehalt',
                    category: 'Gehalt',
                    counterparty: 'Arbeitgeber GmbH',
                }),
            ]);
            upsertAccount('qonto:demo-fw-geschaeft', [
                tx({
                    id: 'demo-qonto-1',
                    accountKey: 'qonto:demo-fw-geschaeft',
                    source: 'qonto',
                    amount: -457.43,
                    bookingDate: '2025-01-01',
                    purpose: 'Miete Büro',
                    category: 'Miete/Raumkosten',
                }),
            ]);
        });

        afterEach(() => {
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousAssistant === undefined) delete process.env.STEUER_ASSISTANT;
            else process.env.STEUER_ASSISTANT = previousAssistant;
            if (previousAutonomy === undefined) delete process.env.STEUER_ASSISTANT_AUTONOMY;
            else process.env.STEUER_ASSISTANT_AUTONOMY = previousAutonomy;
            rmSync(dir, { recursive: true, force: true });
            rmSync(manifestDir, { recursive: true, force: true });
            clearActions();
            clearCatalogToolTiers();
            vi.unstubAllGlobals();
        });

        // ── The catalog knows the reads ─────────────────────────────────────────────────────────

        await it('registers every new read with a network flag', async () => {
            const names = [
                'list_approval_requests',
                'get_approval_request',
                'list_command_journal',
                'get_command_journal_entry',
                'list_projects',
                'get_project',
                'list_project_rules',
                'list_time_entries',
                'time_report',
                'current_time_tracking',
                'ledger_status',
                'show_config',
                'validate_config',
                'check_apis',
                'build_revenue_listing',
                'get_tax_account_report',
                'compute_financing_need',
                'compute_household_budget',
                'compute_financing_scenarios',
                'compute_financing_documents',
                'camt_export_summary',
                'camt_export_list',
                'camt_export_search',
                'qonto_export_summary',
                'qonto_export_list',
                'qonto_export_search',
                'show_mail_config',
                'generate_ustva_xml',
                'generate_euer_xml',
                'generate_uste_xml',
                'generate_gewst_xml',
                'generate_feststellung_xml',
                'generate_est_xml',
                'validate_ustva_eric',
                'validate_euer_eric',
                'validate_uste_eric',
                'validate_gewst_eric',
                'validate_feststellung_eric',
                'validate_est_eric',
            ];
            for (const name of names) {
                const action = CATALOG[name];
                expect(action).toBeTruthy();
                expect(action?.effects).toBe('read');
                // The flag is REQUIRED: a read that does not say whether it leaves the machine
                // would make the `openWorldHint` annotation a guess.
                expect(typeof action?.network).toBe('boolean');
            }
        });

        await it('says a read that leaves the machine through its network flag', async () => {
            // The local reads: the ledger, the manifest, the config, the store.
            expect(CATALOG['ledger_status']?.network).toBe(false);
            expect(CATALOG['show_config']?.network).toBe(false);
            expect(CATALOG['list_time_entries']?.network).toBe(false);
            expect(CATALOG['get_tax_account_report']?.network).toBe(false);
            // The network reads: Paperless, Qonto, the bank.
            expect(CATALOG['list_paperless_mail_accounts']?.network).toBe(true);
            expect(CATALOG['list_qonto_clients']?.network).toBe(true);
            expect(CATALOG['check_apis']?.network).toBe(true);
        });

        // ── The reads return data ───────────────────────────────────────────────────────────────

        await it('reads the ledger state as data', async () => {
            const report = (await runAction('ledger_status', {}, RUN)) as {
                accounts?: unknown;
                transactions?: number;
                dbPath?: string;
            };
            // The counts, as NUMBERS — the data, not a formatted table.
            expect(typeof report.accounts).toBe('number');
            expect(typeof report.transactions).toBe('number');
            expect(typeof report.dbPath).toBe('string');
        });

        await it('reads the configuration with the secrets redacted', async () => {
            const config = (await runAction('show_config', { path: manifestPath }, RUN)) as {
                entities?: unknown[];
            };
            expect(Array.isArray(config.entities)).toBe(true);
            // The answer is JSON — and a secret would show up as a value. The demo manifest has
            // no secret, so the redaction is checked on the ANSWER's shape, not on a guess.
            expect(JSON.stringify(config)).not.toContain('"token":');
        });

        await it('lists the last commands of the journal, and never their arguments', async () => {
            for (const name of ['Erste', 'Zweite', 'Dritte']) {
                await runAction('save_contact', { entityId: 'privat', name, iban: 'DE00' }, RUN);
            }
            const journal = (await runAction('list_command_journal', { limit: 2 }, RUN)) as { seq: number }[];
            const last = readJournal(ledgerDbPath())
                .slice(-2)
                .map((row) => row.seq);
            expect(journal.map((row) => row.seq)).toStrictEqual(last);
            expect(JSON.stringify(journal)).not.toContain('DE00');
        });

        await it('reads the projects of an entity', async () => {
            const projects = (await runAction('list_projects', { entityId: 'privat' }, RUN)) as unknown[];
            expect(Array.isArray(projects)).toBe(true);
        });

        await it('reads the time entries and their summary', async () => {
            const entries = (await runAction('list_time_entries', { entityId: 'privat' }, RUN)) as unknown[];
            expect(Array.isArray(entries)).toBe(true);
            const summary = (await runAction('time_report', { entityId: 'privat' }, RUN)) as unknown[];
            expect(Array.isArray(summary)).toBe(true);
        });

        await it('reads the approval queue', async () => {
            const requests = (await runAction('list_approval_requests', {}, RUN)) as unknown[];
            expect(Array.isArray(requests)).toBe(true);
        });

        await it('reads the mailbox setup without the password', async () => {
            const setup = (await runAction('show_mail_config', { entityId: 'privat' }, RUN)) as {
                konfiguriert?: boolean;
                passwortGespeichert?: boolean;
            };
            expect(typeof setup.konfiguriert).toBe('boolean');
            // The password itself never appears — only whether one is stored.
            expect(typeof setup.passwortGespeichert).toBe('boolean');
            expect(Object.keys(setup)).not.toContain('passwort');
        });

        // ── A read leaves no journal row ─────────────────────────────────────────────────────────

        await it('leaves no journal row behind', async () => {
            const before = readJournal(dbPath).length;
            await runAction('ledger_status', {}, RUN);
            await runAction('list_projects', { entityId: 'privat' }, RUN);
            await runAction('list_command_journal', { limit: 10 }, RUN);
            // Not one row: a read changed nothing, so the journal says nothing about it.
            expect(readJournal(dbPath).length).toBe(before);
        });

        // ── The network flag becomes the MCP annotation ─────────────────────────────────────────

        await it('derives openWorldHint from the network flag', async () => {
            const tools = mcpTools();
            // A local read: the tool says it stays on the machine.
            const local = tools.find((tool) => tool.name === 'ledger_status');
            expect(local).toBeTruthy();
            expect(local?.openWorld).toBe(false);
            // A network read: the tool says it leaves the machine.
            const network = tools.find((tool) => tool.name === 'list_qonto_clients');
            expect(network).toBeTruthy();
            expect(network?.openWorld).toBe(true);
        });

        await it('exposes every new read as a read-only tool', async () => {
            const tools = mcpTools();
            for (const name of ['ledger_status', 'list_projects', 'list_time_entries', 'show_config']) {
                const tool = tools.find((t) => t.name === name);
                expect(tool).toBeTruthy();
                expect(tool?.readOnly).toBe(true);
            }
        });

        // ── The secret rule for reads ───────────────────────────────────────────────────────────

        await it('strips the password off a Paperless mail account', async () => {
            // The Paperless back-end is FAKED: the answer of a real instance carries the IMAP
            // password, and that is exactly what the read must not hand out.
            const previousBase = process.env.PAPERLESS_BASE_URL;
            const previousToken = process.env.PAPERLESS_API_TOKEN;
            process.env.PAPERLESS_BASE_URL = 'https://paperless.test';
            process.env.PAPERLESS_API_TOKEN = 'test-token';
            vi.stubGlobal(
                'fetch',
                vi.fn(async (url: string) => {
                    const body = url.includes('/api/mail_accounts/')
                        ? {
                              count: 1,
                              results: [
                                  {
                                      id: 1,
                                      name: 'Postfach',
                                      imap_server: 'imap.example.org',
                                      imap_port: 993,
                                      username: 'belege@example.org',
                                      password: 'GEHEIM',
                                  },
                              ],
                          }
                        : { count: 0, results: [] };
                    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
                }),
            );
            try {
                const accounts = (await runAction('list_paperless_mail_accounts', {}, RUN)) as {
                    results?: { password?: string; imap_server?: string }[];
                };
                const first = accounts.results?.[0];
                expect(first?.imap_server).toBe('imap.example.org');
                // The credential is NOT part of the answer — that is the whole point.
                expect(first?.password).toBeUndefined();
                expect(JSON.stringify(accounts)).not.toContain('GEHEIM');
            } finally {
                if (previousBase === undefined) delete process.env.PAPERLESS_BASE_URL;
                else process.env.PAPERLESS_BASE_URL = previousBase;
                if (previousToken === undefined) delete process.env.PAPERLESS_API_TOKEN;
                else process.env.PAPERLESS_API_TOKEN = previousToken;
            }
        });

        await it('keeps a credential out of the configuration answer', async () => {
            const demo = JSON.parse(readFileSync(DEMO_MANIFEST, 'utf8')) as {
                entities: FixtureEntity[];
                [k: string]: unknown;
            };
            const business = demo.entities.find((e) => e.id === 'gbr');
            if (!business) throw new Error('Die Demo hat keine Business-Entität.');
            const made = writeManifestFixture({
                ...demo,
                entities: [{ ...business, accounts: ['qonto:demo-fw-geschaeft'] }],
                paperless: { url: 'https://pl.test', token: 'GEHEIM-TOKEN' },
                app: { mcp: { enabled: true, allowWrite: true } },
            });
            try {
                const config = (await runAction('show_config', { path: made.path }, RUN)) as {
                    paperless?: { token?: string };
                };
                // The setup is there …
                expect(config.paperless?.token).toBeUndefined();
                // … and the credential is not.
                expect(JSON.stringify(config)).not.toContain('GEHEIM-TOKEN');
            } finally {
                rmSync(made.dir, { recursive: true, force: true });
            }
        });

        // ── Under the read-only autonomy ────────────────────────────────────────────────────────

        await it('reads under the read-only autonomy', async () => {
            // The assistant's own server: under `read-only` it exposes no write tool at all —
            // not a hand-written one and not a generated one. The READS stay: they change
            // nothing, so a read-only agent may read.
            process.env.STEUER_ASSISTANT = '1';
            process.env.STEUER_ASSISTANT_AUTONOMY = 'read-only';
            const server = createMcpServerWithTools({
                config: DEFAULT_SYNC_CONFIG,
            } as unknown as AppContext);
            const client = new Client({ name: 'test', version: '1' });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

            // The reads are there, some of them once they are asked for …
            const wanted = ['ledger_status', 'show_config', 'list_projects'];
            const writes = ['add_time_entry', 'trash_paperless_document'];
            await client.callTool({ name: 'open_tools', arguments: { names: [...wanted, ...writes] } });
            const names = (await client.listTools()).tools.map((tool) => tool.name);
            for (const name of wanted) expect(names).toContain(name);
            // … and a write is not, asked for or not.
            for (const name of writes) expect(names).not.toContain(name);

            await client.close();
        });
    });
};

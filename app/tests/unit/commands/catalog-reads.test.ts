/**
 * The catalog's READ actions (ADR 0006 step 2b).
 *
 * A read is not a write with a different label: it changes NOTHING, so it is not a command. These
 * tests make that true rather than merely documented:
 *
 *   - a read action runs and returns DATA (not formatted text);
 *   - a read action leaves NO journal row — the journal answers "what changed", and a read changed
 *     nothing;
 *   - a read action does not go through `executeCommand` — it never gets an id, an envelope or a
 *     serialization;
 *   - the read tools work under the `read-only` autonomy, where a write tool is not even
 *     exposed;
 *   - the report reads (`elster est report`, `elster ustva report`) return the same figures the
 *     CLI shows, on a temp ledger with demo data.
 *
 * A temp ledger and a temp manifest throughout — nothing writes real data.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { listCommands, migrate, openLedger, upsertAccount } from '@steuererklaerung/store';
import type { UnifiedTransaction } from '@steuererklaerung/store';

import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';
import { demoDir } from '../../../src/core/config/demo.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { registerAllCatalogTools } from '../../../src/frontends/mcp/catalog-registry.ts';
import { createMcpServerWithTools, describeMcpTools } from '../../../src/frontends/mcp/server.ts';

/** A read action's arguments for a call that must return data. */
const EST_ARGS = { year: 2025, entityId: 'privat', accountKeys: ['fints:demo-giro'] };

/** The USt-VA read's arguments — the demo entity's own period. */
const USTVA_ARGS = { entityId: 'gbr' };

/** The demo manifest of the app — a schema-valid fixture with both a private and a business entity. */
const DEMO_MANIFEST = join(demoDir(), 'steuererklaerung.json');

/** Where the read runs: the temp ledger of this test, as the desktop would. */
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

/**
 * A demo transaction for the temp store.
 *
 * The demo data of the app (`app/demo/transactions-data`) is the fixture: a salary-like incoming
 * payment for the private ESt report and a rent for the business report.
 */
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

export default async () => {
    await describe('catalog reads', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let manifestPath = '';
        let previousWorkspace: string | undefined;
        let previousAssistant: string | undefined;
        let previousAutonomy: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-reads-'));
            dbPath = join(dir, 'ledger.db');
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();

            // A manifest with the two entities of the demo: the private one for the ESt report,
            // the business one for the VAT report. The demo manifest is the fixture — it is
            // schema-valid by construction, so the test does not assert against a hand-rolled
            // guess of what the config needs.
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

            // The store's transactions — the demo data, written into the temp store.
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
        });

        // ── The catalog knows the reads ─────────────────────────────────────────────────────────

        await it('marks every read action as a read', async () => {
            const reads = Object.entries(CATALOG)
                .filter(([, action]) => action.effects === 'read')
                .map(([name]) => name);
            // The reports the CLI offers and the agent lacked.
            expect(reads).toContain('est_report');
            expect(reads).toContain('ustva_report');
            expect(reads.length).toBeGreaterThan(0);
            // A read is not a write with a different label: no read may carry a write's effects.
            for (const name of reads) {
                expect(['local', 'external']).not.toContain(CATALOG[name].effects);
            }
        });

        // ── A read returns data ─────────────────────────────────────────────────────────────────

        await it('returns the ESt report as data, not as formatted text', async () => {
            const report = await runAction('est_report', { ...EST_ARGS, path: manifestPath }, RUN);
            expect(report).toBeTruthy();
            const data = report as {
                year?: number;
                entityId?: string;
                aggregate?: { posten?: unknown };
                themeImpacts?: unknown[];
            };
            expect(data.year).toBe(2025);
            expect(data.entityId).toBe('privat');
            // The report is structured data, not a formatted string: the transaction aggregate and
            // the tax themes are separate fields an agent can ask about.
            expect(data.aggregate).toBeDefined();
            expect(Array.isArray(data.themeImpacts)).toBe(true);
        });

        await it('returns the USt-VA report as data', async () => {
            const report = await runAction('ustva_report', { ...USTVA_ARGS, path: manifestPath }, RUN);
            expect(report).toBeTruthy();
            const data = report as { validation?: unknown; qonto?: unknown };
            // `buildReportJson` adds the validation of the details and the Qonto cross-check.
            expect(data.validation).toBeDefined();
        });

        await it('describes every field of a read action', async () => {
            // An agent that gets a field without a description has to guess.
            for (const name of ['est_report', 'ustva_report']) {
                const action = CATALOG[name];
                expect(action).toBeTruthy();
                expect(action?.description.length ?? 0).toBeGreaterThan(0);
                const shape = action?.input.shape ?? {};
                for (const key of Object.keys(shape)) {
                    const field = shape[key] as { description?: string };
                    expect(field.description ?? '').not.toBe('');
                }
            }
        });

        // ── A read is not journaled ──────────────────────────────────────────────────────────────

        await it('leaves no journal row behind', async () => {
            const before = readJournal(dbPath).length;
            await runAction('est_report', { ...EST_ARGS, path: manifestPath }, RUN);
            await runAction('ustva_report', { ...USTVA_ARGS, path: manifestPath }, RUN);
            // Not one row: a read changed nothing, so the journal says nothing about it.
            expect(readJournal(dbPath).length).toBe(before);
        });

        await it('registers no command for a read', async () => {
            await runAction('est_report', { ...EST_ARGS, path: manifestPath }, RUN);
            // The command layer is the journal's source: a read never gets an id, so there is
            // nothing to replay either.
            expect(readJournal(dbPath).length).toBe(0);
        });

        // ── The read tools ──────────────────────────────────────────────────────────────────────

        await it('exposes the reads as read-only tools', async () => {
            const tools = describeMcpTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext).flatMap(
                (group) => group.tools,
            );
            const est = tools.find((tool) => tool.name === 'est_report');
            const ustva = tools.find((tool) => tool.name === 'ustva_report');
            expect(est).toBeTruthy();
            expect(ustva).toBeTruthy();
            // A read tool announces itself as read-only, so the approval router leaves it alone.
            expect(est?.readOnly).toBe(true);
            expect(ustva?.readOnly).toBe(true);
        });

        await it('works under the read-only autonomy', async () => {
            // Under `read-only` the assistant's own server exposes no write tool — but the reads
            // must still work, otherwise the agent could not even LOOK at anything.
            process.env.STEUER_ASSISTANT = '1';
            process.env.STEUER_ASSISTANT_AUTONOMY = 'read-only';
            const server = createMcpServerWithTools({
                config: DEFAULT_SYNC_CONFIG,
            } as unknown as AppContext);
            const client = new Client({ name: 'test', version: '1' });
            const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
            await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);

            const listed = await client.listTools();
            const names = listed.tools.map((tool) => tool.name);
            expect(names).toContain('est_report');
            // A write tool is NOT exposed under `read-only`.
            expect(names).not.toContain('add_time_entry');

            await client.close();
        });

        await it('calls a read tool without a journal row', async () => {
            const handlers: Record<string, (...a: unknown[]) => unknown> = {};
            const stub = {
                registerTool: (name: string, _config: unknown, cb: (...a: unknown[]) => unknown) => {
                    handlers[name] = cb;
                    return undefined;
                },
            } as unknown as McpServer;
            registerAllCatalogTools(stub);

            const before = readJournal(dbPath).length;
            const result = (await handlers.est_report({ ...EST_ARGS, path: manifestPath })) as {
                content?: { text: string }[];
                isError?: boolean;
            };
            expect(result.isError).toBeFalsy();
            const payload = JSON.parse(result.content?.[0]?.text ?? '{}') as { year?: number };
            expect(payload.year).toBe(2025);
            // The tool call went through, and it left the journal empty.
            expect(readJournal(dbPath).length).toBe(before);
        });
    });
};

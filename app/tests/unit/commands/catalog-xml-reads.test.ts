/**
 * The ELSTER XML reads and the Paperless trash (ADR 0006 step 2d, slice 2).
 *
 * Three things are proven here:
 *
 *   - the XML builds answer with the XML ITSELF — the very string the CLI writes to a file, with
 *     the root element the form has;
 *   - the ERiC checks answer with a verdict, and when the library is NOT installed they answer
 *     `available: false` instead of throwing — a missing checker is not a broken form;
 *   - `trash_paperless_document` is a WRITE: it journals exactly one row and it really calls the DMS.
 *
 * The DMS is FAKED: the Paperless back-end is a stubbed `fetch`, so the test never reaches a
 * network. The ELSTER forms are built from the demo manifest and a temp ledger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listCommands, migrate, openLedger, upsertAccount } from '@steuererklaerung/store';
import type { UnifiedTransaction } from '@steuererklaerung/store';

import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';
import { demoDir } from '../../../src/core/config/demo.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';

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

export default async () => {
    await describe('the ELSTER XML reads and the Paperless trash', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousLedger: string | undefined;
        let previousBase: string | undefined;
        let previousToken: string | undefined;

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-xml-'));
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
            previousWorkspace = process.env.STEUER_WORKSPACE;
            process.env.STEUER_WORKSPACE = made.path;
            // The journal goes to the ledger the command layer opens — point it at this test's.
            previousLedger = process.env.LEDGER_DB_PATH;
            process.env.LEDGER_DB_PATH = dbPath;

            upsertAccount('fints:demo-giro', [tx({ id: 'demo-giro-1', accountKey: 'fints:demo-giro' })]);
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
            if (previousLedger === undefined) delete process.env.LEDGER_DB_PATH;
            else process.env.LEDGER_DB_PATH = previousLedger;
            if (previousBase === undefined) delete process.env.PAPERLESS_BASE_URL;
            else process.env.PAPERLESS_BASE_URL = previousBase;
            if (previousToken === undefined) delete process.env.PAPERLESS_API_TOKEN;
            else process.env.PAPERLESS_API_TOKEN = previousToken;
            rmSync(dir, { recursive: true, force: true });
            rmSync(manifestDir, { recursive: true, force: true });
            clearActions();
            clearCatalogToolTiers();
            vi.unstubAllGlobals();
        });

        // ── The XML builds answer with the XML ─────────────────────────────────────────────────

        await it('builds the USt-VA as XML with its root element', async () => {
            const answer = (await runAction(
                'generate_ustva_xml',
                { entityId: 'gbr', year: 2025, quarter: 1 },
                RUN,
            )) as { xml?: string };
            expect(typeof answer.xml).toBe('string');
            // The root of the USt-VA form — not a path to a file.
            expect(answer.xml).toContain('<Anmeldungssteuern');
            expect(answer.xml).toContain('ustva/v2025');
            expect(answer.xml).toContain('</Anmeldungssteuern>');
        });

        await it('builds the ESt as XML with its root element', async () => {
            const answer = (await runAction('generate_est_xml', { entityId: 'privat', year: 2025 }, RUN)) as {
                xml?: string;
            };
            expect(typeof answer.xml).toBe('string');
            // The root of the E10 form.
            expect(answer.xml).toContain('<E10');
            expect(answer.xml).toContain('</E10>');
        });

        await it('builds the XML without writing a file', async () => {
            const before = readJournal(dbPath).length;
            await runAction('generate_ustva_xml', { entityId: 'gbr', year: 2025, quarter: 1 }, RUN);
            await runAction('generate_est_xml', { entityId: 'privat', year: 2025 }, RUN);
            // A read leaves nothing behind: no file, no journal row.
            expect(readJournal(dbPath).length).toBe(before);
        });

        // ── The ERiC checks ───────────────────────────────────────────────────────────────────

        await it('answers with a verdict — or says the checker is not there', async () => {
            const answer = (await runAction('validate_est_eric', { entityId: 'privat', year: 2025 }, RUN)) as {
                available?: boolean;
                valid?: boolean;
                message?: string;
            };
            // The shape is always the same, so a caller can branch on it.
            expect(typeof answer.available).toBe('boolean');
            expect(typeof answer.valid).toBe('boolean');
            if (answer.available === false) {
                // The library is missing: the answer says so and names the way out.
                expect(typeof answer.message).toBe('string');
                expect((answer.message ?? '').length).toBeGreaterThan(0);
            }
        });

        await it('answers the USt-VA check with a verdict too', async () => {
            const answer = (await runAction(
                'validate_ustva_eric',
                { entityId: 'gbr', year: 2025, quarter: 1 },
                RUN,
            )) as { available?: boolean; valid?: boolean };
            expect(typeof answer.available).toBe('boolean');
            expect(typeof answer.valid).toBe('boolean');
        });

        await it('marks the ERiC check as a local read', async () => {
            // ERiC is a LOCAL library: it loads a shared object from disk, asks no server and
            // needs no PIN. Only the build that aggregates the invoices reaches the network.
            expect(CATALOG['validate_est_eric']?.network).toBe(false);
            expect(CATALOG['generate_est_xml']?.network).toBe(false);
        });

        // ── The Paperless trash ───────────────────────────────────────────────────────────────

        await it('trashes a document in the DMS and journals one row', async () => {
            previousBase = process.env.PAPERLESS_BASE_URL;
            previousToken = process.env.PAPERLESS_API_TOKEN;
            process.env.PAPERLESS_BASE_URL = 'https://paperless.test';
            process.env.PAPERLESS_API_TOKEN = 'test-token';

            const calls: string[] = [];
            vi.stubGlobal(
                'fetch',
                vi.fn(async (url: string, init?: { method?: string }) => {
                    calls.push(`${init?.method ?? 'GET'} ${url}`);
                    return { ok: true, status: 204, text: async () => '' };
                }),
            );

            const before = readJournal(dbPath).length;
            const answer = (await runAction('trash_paperless_document', { id: 42 }, RUN)) as {
                id?: number;
                trashed?: boolean;
            };
            // The DMS really got the request.
            expect(calls.some((call) => call.includes('/api/documents/42/'))).toBe(true);
            expect(calls.some((call) => call.startsWith('DELETE'))).toBe(true);
            // The answer says what happened.
            expect(answer.id).toBe(42);
            expect(answer.trashed).toBe(true);
            // And the write left exactly ONE journal row behind.
            const rows = readJournal(dbPath);
            expect(rows.length).toBe(before + 1);
            expect(rows.at(-1)?.action).toBe('trash_paperless_document');
        });

        await it('is a write that the read-only autonomy blocks', async () => {
            // The trash is NOT a read: it removes the document from the lists.
            expect(CATALOG['trash_paperless_document']?.effects).toBe('external');
        });
    });
};

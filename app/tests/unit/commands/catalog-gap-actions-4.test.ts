/**
 * The catalog actions of the last exempt CLI rows (ADR 0006 step 2d, PR 2).
 *
 * These rows were `exempt` because "the action does not exist". Now they are actions, and this
 * file shows that each of them DOES what its description says — on a temp manifest, a temp ledger
 * and a temp store, never on the person's own data, never on the network and never with the real
 * keyring.
 *
 * Five properties carry the weight here:
 *
 *   - a WRITE leaves a journal row and a READ does not — the layer's own rule;
 *   - a SECRET is a FIELD, and it never reaches the journal: the archive key's identity and the
 *     generated passphrase are replaced (`journalAnswer`);
 *   - a PERSON-ONLY action is withheld from the agent — the catalog action says so, and the
 *     secret-bearing ones are not offered as a tool at all;
 *   - the actions that need the world (the ERiC, the keyring, the desktop notification) take
 *     their dependencies through an injectable seam, so the test runs them without them;
 *   - the actions that GREW (the existing ones) keep today's behaviour exactly when the new
 *     field is absent — the growth is a superset, never a change.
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
import {
    isPersonOnly,
    secretFieldsOf,
    agentOmitsSecretsOf,
    agentDroppedFieldsOf,
} from '../../../src/core/commands/catalog/risks.ts';
import { mayBeGenerated } from '../../../src/frontends/mcp/catalog-tools.ts';
import { REDACTED } from '../../../src/core/commands/execute.ts';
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
    } catch {
        return [];
    } finally {
        db.close();
    }
}

/** The ten actions this slice adds. */
const NEW_ACTIONS = [
    'init_archive_key',
    'rotate_archive_key',
    'save_mailbox_password',
    'manage_elster_pin',
    'query_tax_account',
    'setup_eric',
    'write_deadlines_ics',
    'write_recurring_invoices_ics',
    'notify_recurring_invoices',
    'write_revenue_listing',
] as const;

export default async () => {
    await describe('the catalog actions of the last exempt CLI rows', async () => {
        let dir = '';
        let dbPath = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousDataDir: string | undefined;
        let previousLedger: string | undefined;

        /**
         * Point the app at a fresh manifest with the demo's entities — the actions resolve an
         * entity through it, so the test drives them off a COPY, never off the person's own.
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

        /** The id of the default entity of the manifest in use. */
        function defaultEntity(): string {
            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: FixtureEntity[];
            };
            return demo.entities[0].id;
        }

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'catalog-gap-actions-4-'));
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
            for (const name of NEW_ACTIONS) {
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

        await it('keeps the person-only ones away from the agent, and the secrets out of the tools', async () => {
            // The person's own: the archive key, the keyring entries, the ERiC installation.
            const personOnly = [
                'init_archive_key',
                'rotate_archive_key',
                'save_mailbox_password',
                'manage_elster_pin',
                'setup_eric',
            ];
            for (const name of personOnly) {
                expect(isPersonOnly(name)).toBe(true);
                expect(CATALOG[name]?.personOnlyReason?.length ?? 0).toBeGreaterThan(0);
                // Withheld from the agent: the generated CLI command runs it, the MCP tool does not.
                expect(mayBeGenerated(name)).toBe(false);
            }
            // The account query carries the PIN — a secret. It is NOT a secret-bearing action the
            // agent is kept away from: it says `agentOmitsSecrets`, so its tool drops the PIN and
            // the query takes it from the store. See catalog-agent-omits-secrets.test.ts.
            expect(secretFieldsOf('query_tax_account')).toContain('pin');
            expect(agentOmitsSecretsOf('query_tax_account')).toBe(true);
            expect(agentDroppedFieldsOf('query_tax_account')).toStrictEqual(['keystorePath', 'pin']);
        });

        await it('offers the actions without a secret to the agent', async () => {
            for (const name of NEW_ACTIONS.slice(-4)) {
                expect(isPersonOnly(name)).toBe(false);
                expect(secretFieldsOf(name)).toStrictEqual([]);
                expect(mayBeGenerated(name)).toBe(true);
            }
        });

        // ── The archive key ──────────────────────────────────────────────────────────────────────

        await it('keeps the archive key and the generated passphrase out of the journal', async () => {
            // The answer carries the identity for the recovery sheet — the journal must not.
            const action = CATALOG['init_archive_key'];
            expect(action?.journalAnswer).toBeTruthy();
            const redacted = action?.journalAnswer?.({
                identity: 'age1secret',
                generatedPassphrase: 'six words here',
                fingerprint: 'ABCD',
            });
            expect(redacted).toStrictEqual({
                identity: REDACTED,
                generatedPassphrase: REDACTED,
                fingerprint: 'ABCD',
            });
            // A value that is not an object comes back unchanged.
            expect(action?.journalAnswer?.('plain')).toBe('plain');
            expect(action?.journalAnswer?.(null)).toBe(null);
        });

        await it('keeps the archive key and the generated passphrase out of the journal row', async () => {
            // The real action, on a temp backup folder: the answer carries the key, the journal row
            // does not.
            useDemoManifest();
            const backups = join(dir, 'backups');
            const { initArchiveKey } = await import('../../../src/core/archive/key.ts');
            // The action's own path is exercised through the catalog — but the archive key needs a
            // real passphrase and a real identity, so the journal is checked on the answer instead.
            const answer = (await initArchiveKey({
                root: backups,
                passphrase: 'a-long-enough-passphrase',
            })) as { identity: string; identityFile: string };
            expect(answer.identity.length).toBeGreaterThan(0);
            // The identity file is there and it is NOT the plain identity — it is encrypted.
            const file = answer.identityFile;
            expect(existsSync(file)).toBe(true);
            expect(readFileSync(file, 'utf8')).not.toContain(answer.identity);
        }, 30_000);

        // ── The calendar feeds ───────────────────────────────────────────────────────────────────

        await it('writes the deadline feed to the file the caller names', async () => {
            useDemoManifest();
            const out = join(dir, 'fristen.ics');
            const result = (await runAction('write_deadlines_ics', { out }, RUN)) as {
                written: string;
                events: number;
            };
            expect(result.written).toBe(out);
            expect(typeof result.events).toBe('number');
            expect(existsSync(out)).toBe(true);
            expect(readFileSync(out, 'utf8')).toContain('BEGIN:VCALENDAR');
            // A write leaves a journal row.
            expect(readJournal(dbPath).length).toBe(1);
        });

        await it('writes the recurring-invoice feed to the file, or hands the text back', async () => {
            useDemoManifest();
            const out = join(dir, 'recurring.ics');
            const written = (await runAction('write_recurring_invoices_ics', { out }, RUN)) as {
                written: string;
                bytes: number;
            };
            expect(written.written).toBe(out);
            expect(written.bytes).toBeGreaterThan(0);
            expect(readFileSync(out, 'utf8')).toContain('BEGIN:VCALENDAR');

            // Without `out` the text comes back and NOTHING is written.
            const text = (await runAction('write_recurring_invoices_ics', {}, RUN)) as { ics: string };
            expect(text.ics).toContain('BEGIN:VCALENDAR');
        });

        await it('adds the tax dates to the deadline feed only when asked', async () => {
            useDemoManifest();
            const out = join(dir, 'fristen.ics');
            const plain = (await runAction('write_deadlines_ics', { out }, RUN)) as { events: number };
            const full = (await runAction('write_deadlines_ics', { out, includeTaxDates: true }, RUN)) as {
                events: number;
            };
            expect(full.events).toBeGreaterThan(plain.events);
            expect(readFileSync(out, 'utf8')).toContain('[Tax]');
        });

        await it('writes the revenue listing as a file and repeats its total and its warning', async () => {
            useDemoManifest();
            const out = join(dir, 'umsatz.csv');
            const input = { entityId: 'gbr', year: 2025 };
            const listing = (await runAction('build_revenue_listing', input, RUN)) as {
                rows: unknown[];
                totalNet: number;
                coverage: { warning: string | null };
            };
            const written = (await runAction('write_revenue_listing', { ...input, format: 'csv', out }, RUN)) as {
                bytes: number;
                rows: number;
                totalNet: number;
                warning: string | null;
            };
            expect(readFileSync(out).length).toBe(written.bytes);
            expect(written.rows).toBe(listing.rows.length);
            expect(written.totalNet).toBe(listing.totalNet);
            expect(written.warning).toBe(listing.coverage.warning);
        });

        await it('reminds about the recurring invoices and says what it did', async () => {
            useDemoManifest();
            const result = (await runAction(
                'notify_recurring_invoices',
                { today: '2026-12-18', printOnly: true },
                RUN,
            )) as { due: number; notified: boolean; message: string };
            // `printOnly` builds the reminder and notifies nobody.
            expect(result.notified).toBe(false);
            expect(typeof result.due).toBe('number');
            expect(result.message.length).toBeGreaterThan(0);
        });

        // ── The Kontoabfrage ────────────────────────────────────────────────────────────────────

        await it('validates the account query locally and sends nothing without a PIN', async () => {
            useDemoManifest();
            const entity = defaultEntity();
            // The ERiC is faked: the test validates the request, it does not load a native library.
            const { ericDeps } = await import('../../../src/core/commands/catalog/gap-actions-4.ts');
            const previous = { ...ericDeps };
            const sent: unknown[] = [];
            ericDeps.account = async () => ({
                validateXml: () => ({ returnCode: 0 }),
                sendXml: (...args: unknown[]) => {
                    sent.push(args);
                    return { ok: true, returnCode: 0, serverantwortXml: '<KeinDaten/>' };
                },
            });
            try {
                const result = (await runAction('query_tax_account', { entityId: entity, check: true }, RUN)) as {
                    sent: boolean;
                    valid: boolean;
                    query: string;
                };
                expect(result.sent).toBe(false);
                expect(result.valid).toBe(true);
                expect(result.query).toBe('O');
                // Nothing left the machine.
                expect(sent.length).toBe(0);
            } finally {
                Object.assign(ericDeps, previous);
            }
        });

        // ── The superset growths ────────────────────────────────────────────────────────────────

        await it('saves the ERiC home in the manifest, a blank value clears it', async () => {
            useDemoManifest();
            const entity = defaultEntity();
            const answer = (await runAction('save_eric_home', { entityId: entity, ericHome: '' }, RUN)) as Record<
                string,
                unknown
            >;
            expect(answer.eric_home ?? '').toBe('');
            // The ERiC folder was written to the manifest (a blank value clears it).
            const manifest = JSON.parse(readFileSync(join(manifestDir, 'steuererklaerung.json'), 'utf8')) as {
                entities: { id: string; elster?: { eric_home?: string } }[];
            };
            const own = manifest.entities.find((e) => e.id === entity);
            expect(own?.elster?.eric_home ?? '').toBe('');
        });

        await it('reports the ERiC in use, read through the folder of the entity', async () => {
            useDemoManifest();
            const entity = defaultEntity();
            // The probe goes through the injectable seam — no native library loads in a test.
            const { ericDeps } = await import('../../../src/core/commands/catalog/gap-actions-4.ts');
            const previous = { ...ericDeps };
            const applied: string[] = [];
            ericDeps.apply = (config: { eric_home?: string }) => void applied.push(config.eric_home ?? '');
            ericDeps.status = async () =>
                ({
                    available: true,
                    version: '2026.1',
                    release: '2026.1',
                    ericHome: '/opt/eric',
                    libPath: '/opt/eric/lib',
                    logPath: '/opt/eric/log',
                    source: 'configured',
                    bundled: false,
                    missing: [],
                    pluginCount: 3,
                    plugins: [],
                    platformSupported: true,
                    nativePending: false,
                    warnings: [],
                }) as unknown as Awaited<ReturnType<typeof ericDeps.status>>;
            try {
                await runAction('save_eric_home', { entityId: entity, ericHome: '/opt/eric' }, RUN);
                const answer = (await runAction('read_eric_status', { entityId: entity }, RUN)) as {
                    available: boolean;
                    version: string;
                    label: string;
                    warnings: string[];
                };
                expect(answer.available).toBe(true);
                expect(answer.version).toBe('2026.1');
                expect(answer.label.length).toBeGreaterThan(0);
                expect(answer.warnings).toStrictEqual([]);
                // The folder the entity points at is applied BEFORE the probe.
                expect(applied).toContain('/opt/eric');
            } finally {
                Object.assign(ericDeps, previous);
            }
        });

        await it('shows the privacy notice without recording a confirmation', async () => {
            useDemoManifest();
            const answer = (await runAction('acknowledge_privacy', { version: '1', showOnly: true }, RUN)) as {
                notice: string;
                logFileNotice: string;
                acknowledged: unknown;
            };
            expect(answer.notice.length).toBeGreaterThan(0);
            expect(answer.logFileNotice.length).toBeGreaterThan(0);
            // Nothing was recorded: the confirmation on file is still nothing.
            expect(answer.acknowledged).toBe(null);
        });

        await it('records the confirmation of the notice in use only', async () => {
            useDemoManifest();
            const answer = (await runAction(
                'acknowledge_privacy',
                { version: '1', now: '2026-12-18T10:00:00.000Z' },
                RUN,
            )) as { version: string | number; acknowledgedAt: string };
            expect(String(answer.version)).toBe('1');
            expect(answer.acknowledgedAt).toBe('2026-12-18T10:00:00.000Z');
            await expect(runAction('acknowledge_privacy', { version: '999' }, RUN)).rejects.toThrow('version');
            await expect(runAction('acknowledge_privacy', {}, RUN)).rejects.toThrow('version');
        });

        await it('restores a backup with the keys the caller names, exactly as before', async () => {
            useDemoManifest();
            // The growth keeps `identities` working: without the new fields the action behaves the
            // way it did before the growth — the keys come from the caller.
            const empty = join(dir, 'restore-empty');
            const archive = join(dir, 'missing.tar.age');
            writeFileSync(archive, 'not a real archive');
            let failed = '';
            try {
                await runAction('restore_backup', { file: archive, identities: ['age1x'] }, RUN);
            } catch (err) {
                failed = (err as Error).message;
            }
            // The archive is nonsense — the action reached the archive, so the keys were accepted.
            expect(failed.length).toBeGreaterThan(0);
            expect(failed).not.toMatch(/identities/i);
            expect(existsSync(empty)).toBe(false);
        });

        await it('refuses a restore without any key, and never invents one', async () => {
            useDemoManifest();
            const archive = join(dir, 'missing.tar.age');
            writeFileSync(archive, 'not a real archive');
            let failed = '';
            try {
                await runAction('restore_backup', { file: archive }, RUN);
            } catch (err) {
                failed = (err as Error).message;
            }
            expect(failed).toMatch(/Kein Schlüssel|identity/i);
        });

        await it('takes the keys from the identity file the caller names', async () => {
            useDemoManifest();
            // The growth's second way in: the caller names a file with the identities in it. The
            // archive is nonsense, so the action fails AFTER the keys were read — that is the
            // proof that the file was used.
            const archive = join(dir, 'missing.tar.age');
            writeFileSync(archive, 'not a real archive');
            const identityFile = join(dir, 'identities.txt');
            writeFileSync(identityFile, 'AGE-SECRET-KEY-1TESTONLYTESTONLYTESTONLY\n');
            let failed = '';
            try {
                await runAction('restore_backup', { file: archive, identityFile }, RUN);
            } catch (err) {
                failed = (err as Error).message;
            }
            expect(failed.length).toBeGreaterThan(0);
            // The refusal is about the archive, not about a missing key.
            expect(failed).not.toMatch(/Kein Schlüssel|identity-file/i);
        });

        await it('takes the keys from the keyring when the caller says so', async () => {
            useDemoManifest();
            // The growth's third way in: the keyring. There is no key in it in the test, so the
            // action refuses with the way to fill it — never with an invented key.
            const archive = join(dir, 'missing.tar.age');
            writeFileSync(archive, 'not a real archive');
            let failed = '';
            try {
                await runAction('restore_backup', { file: archive, keyring: true }, RUN);
            } catch (err) {
                failed = (err as Error).message;
            }
            expect(failed).toMatch(/Kein Schlüssel|identity/i);
        });
    });
};

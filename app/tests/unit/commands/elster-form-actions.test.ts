/**
 * The six tax forms as XML, file and check sheet, and what goes with them: capturing, recording a
 * web filing, the intake of the private return and the live send (ADR 0006).
 *
 * A form built for the wrong accounts, the wrong period or from incomplete figures is a wrong tax
 * return, so these tests look at the figures and at what is refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { upsertAccount } from '@steuererklaerung/store';
import type { UnifiedTransaction } from '@steuererklaerung/store';

import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';
import { ustvaFindings } from '../../../src/core/actions/elster/form-build.ts';
import { createFilingSnapshot, listFilingSnapshots } from '../../../src/core/actions/elster/snapshots.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { demoDir } from '../../../src/core/config/demo.ts';
import type { UstvaAggregateWithDetails } from '../../../src/core/elster/ustva-aggregate.ts';

const RUN = { origin: 'desktop' as const };
const CHILD = '02954736129';

function tx(id: string, accountKey: string, over: Partial<UnifiedTransaction>): UnifiedTransaction {
    return {
        id,
        accountKey,
        source: accountKey.split(':')[0],
        bookingDate: '2025-02-10',
        valueDate: '2025-02-10',
        amount: -100,
        currency: 'EUR',
        counterparty: 'Muster GmbH',
        purpose: 'Test',
        ...over,
    } as UnifiedTransaction;
}

function findings(over: Partial<UstvaAggregateWithDetails>) {
    return ustvaFindings({
        aggregate: { net_19: 0, net_7: 0, vat_out: 0, vat_in: 0 },
        dateFrom: '2025-01-01',
        dateTo: '2025-03-31',
        outgoing: [],
        incoming: [],
        missingBmfRates: [],
        ...over,
    } as UstvaAggregateWithDetails);
}

export default async () => {
    await describe('the tax forms', async () => {
        let dir = '';
        let made = { dir: '', path: '' };

        /** The demo's two entities on accounts of this test, each changed by `change`. */
        function useDemo(change: (entity: FixtureEntity) => void = () => {}): void {
            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: FixtureEntity[];
            };
            for (const entity of demo.entities) {
                entity.accounts = [entity.id === 'privat' ? 'fints:t-privat' : 'qonto:t-firma'];
                change(entity);
            }
            made = writeManifestFixture(demo);
            process.env.STEUER_WORKSPACE = made.path;
        }

        function entityOnDisk(id: string): FixtureEntity {
            const raw = JSON.parse(readFileSync(made.path, 'utf8')) as { entities: FixtureEntity[] };
            const entity = raw.entities.find((e) => e.id === id);
            if (!entity) throw new Error(`no entity ${id}`);
            return entity;
        }

        function reliefOnDisk(): { monate: number; weitere_kinder: number } {
            const est = entityOnDisk('privat').est as {
                jahre: Array<{ jahr: number; entlastung_alleinerziehende: { monate: number; weitere_kinder: number } }>;
            };
            const year = est.jahre.find((j) => j.jahr === 2025);
            if (!year) throw new Error('no year 2025');
            return year.entlastung_alleinerziehende;
        }

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'elster-forms-'));
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', join(dir, 'transactions-data'));
            vi.stubEnv('STEUER_WORKSPACE', join(dir, 'none.json'));
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();
        });

        afterEach(() => {
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
            if (made.dir) rmSync(made.dir, { recursive: true, force: true });
            made = { dir: '', path: '' };
            clearActions();
            clearCatalogToolTiers();
        });

        // ── The figures belong to the entity ─────────────────────────────────────────────────

        await it('counts the bookings of the private accounts without naming them', async () => {
            useDemo();
            const read = (accountKeys?: string[]) =>
                runAction('generate_est_xml', { entityId: 'privat', year: 2025, accountKeys }, RUN) as Promise<{
                    xml: string;
                }>;
            // An account without a single booking would mean “not imported yet”, which is refused.
            await expect(read()).rejects.toThrow('fints:t-privat');
            upsertAccount('fints:t-privat', [tx('t-miete', 'fints:t-privat', { category: 'Miete (privat)' })]);
            const empty = (await read()).xml;
            upsertAccount('fints:t-privat', [
                tx('t-spende', 'fints:t-privat', { amount: -321, category: 'Spenden', purpose: 'Spende Tierheim' }),
            ]);
            const named = (await read(['fints:t-privat'])).xml;
            expect(named).not.toBe(empty);
            expect((await read()).xml).toBe(named);
        });

        await it('gives a tax section without an entity_id to its own entity', async () => {
            useDemo((entity) => {
                for (const key of ['elster', 'est'] as const) {
                    const section = entity[key] as { entity_id?: string } | undefined;
                    if (section) delete section.entity_id;
                }
            });
            const answer = (await runAction('generate_ustva_xml', { year: 2025, quarter: 1 }, RUN)) as { xml: string };
            expect(answer.xml).toContain('<Anmeldungssteuern');
            const { loadManifest, resolveEntity } = await import('../../../src/core/config/index.ts');
            expect(resolveEntity(loadManifest(), 'gbr').elster?.entity_id).toBe('gbr');
        });

        // ── A file for the tax office ─────────────────────────────────────────────────────────

        await it('writes the USt-VA as the file the portal imports', async () => {
            useDemo();
            const outputPath = join(dir, 'out', 'ustva.xml');
            const answer = (await runAction(
                'write_filing_xml',
                { form: 'ustva', entityId: 'gbr', year: 2025, quarter: 2, outputPath },
                RUN,
            )) as { path: string; size: number; portalImport: boolean };
            expect(answer.path).toBe(outputPath);
            expect(answer.portalImport).toBe(true);
            const file = readFileSync(outputPath, 'latin1');
            expect(file.length).toBe(answer.size);
            expect(file).toContain('<Zeitraum>42</Zeitraum>');
            // The envelope belongs to ERiC. The portal rejects a file that has it.
            expect(file).not.toContain('TransferHeader');
        });

        await it('refuses a period on an annual form, and accounts on the USt-VA', async () => {
            useDemo();
            const write = (input: Record<string, unknown>) =>
                runAction('write_filing_xml', { entityId: 'gbr', year: 2025, ...input }, RUN);
            await expect(write({ form: 'uste', quarter: 1 })).rejects.toThrow('quarter');
            await expect(write({ form: 'ustva', quarter: 1, accountKeys: ['qonto:t-firma'] })).rejects.toThrow(
                'accountKeys',
            );
        });

        await it('names what makes the figures incomplete, and only that, as a blocker', async () => {
            const detail = { title: null, total_net: 100, tax_amount: 19, tax_rate: 0.19, date_used: '2025-02-01' };
            expect(findings({ outgoing: [{ id: 1, ...detail }] })).toStrictEqual({ blockers: [], warnings: [] });
            const outgoing = findings({ outgoing: [{ id: 7, ...detail, total_net: null }] });
            expect(outgoing.blockers.length).toBe(1);
            expect(outgoing.blockers[0]).toContain('#7');
            expect(findings({ incoming: [{ id: 8, ...detail, tax_amount: null }] }).blockers[0]).toContain('#8');
            const rate = findings({ missingBmfRates: [{ id: 9, currency: 'USD', month: '2025-02' }] });
            expect(rate.blockers[0]).toContain('USD');
            // An amount that differs from the bank only needs a look.
            const differs = findings({
                incoming: [
                    {
                        id: 10,
                        ...detail,
                        total_gross: 119,
                        qonto_transaction_id: 'q',
                        qonto_transaction_amount: -120,
                        qonto_currency: 'EUR',
                    },
                ],
            });
            expect(differs.blockers).toStrictEqual([]);
            expect(differs.warnings.length).toBe(1);
        });

        // ── Capture, record, send ─────────────────────────────────────────────────────────────

        await it('records a web filing for the quarter it names, not the one in the config', async () => {
            useDemo();
            const answer = (await runAction(
                'record_web_filing',
                { entityId: 'gbr', year: 2025, formType: 'ustva', quarter: 3, transferticket: 'et0000test' },
                RUN,
            )) as { snapshot: { period: string; status: string } };
            expect(answer.snapshot.period).toBe('2025-Q3');
            expect(answer.snapshot.status).toBe('submitted');
            await expect(
                runAction(
                    'record_web_filing',
                    { entityId: 'gbr', year: 2025, formType: 'ustva', transferticket: 'et0000test' },
                    RUN,
                ),
            ).rejects.toThrow();
            expect(listFilingSnapshots('gbr', 2025, 'ustva').length).toBe(1);
        });

        await it('refuses a snapshot named by id that is another return', async () => {
            useDemo();
            const q1 = await createFilingSnapshot('gbr', 2025, 'ustva', { quarter: 1 });
            const check = (input: Record<string, unknown>) =>
                runAction(
                    'check_submit_readiness',
                    { entityId: 'gbr', year: 2025, formType: 'ustva', snapshotId: q1.id, ...input },
                    RUN,
                );
            await check({});
            await check({ period: '2025-Q1' });
            await expect(check({ period: '2025-Q2' })).rejects.toThrow(q1.id);
            await expect(check({ year: 2024 })).rejects.toThrow(q1.id);
            await expect(check({ formType: 'uste' })).rejects.toThrow(q1.id);
            await expect(check({ entityId: 'privat' })).rejects.toThrow(q1.id);
        });

        await it('says that a live send of an older capture is not covered by the release', async () => {
            useDemo();
            const first = await createFilingSnapshot('gbr', 2025, 'ustva', { quarter: 1 });
            const second = await createFilingSnapshot('gbr', 2025, 'ustva', { quarter: 1 });
            const blockers = async (snapshotId: string) =>
                (
                    (await runAction(
                        'check_submit_readiness',
                        { entityId: 'gbr', year: 2025, formType: 'ustva', mode: 'live', snapshotId },
                        RUN,
                    )) as { blockers: string[] }
                ).blockers;
            const [older, newest] = [await blockers(first.id), await blockers(second.id)];
            expect(older.length).toBe(newest.length + 1);
        });

        await it('never takes a stored PIN for a live send', async () => {
            useDemo();
            vi.stubEnv('ELSTER_PIN', '123456');
            await expect(
                runAction(
                    'submit_filing',
                    { entityId: 'gbr', year: 2025, formType: 'euer', mode: 'live', allowLive: true },
                    RUN,
                ),
            ).rejects.toThrow('pin');
        });

        // ── The intake of the private return ──────────────────────────────────────────────────

        await it('writes nothing on a dry run', async () => {
            useDemo();
            const before = readFileSync(made.path, 'utf8');
            const common = { entityId: 'privat', year: 2025, dryRun: true };
            const relief = (await runAction(
                'est_intake_entlastung',
                { ...common, alleinstehendMitKind: true, von: '2025-11' },
                RUN,
            )) as { monate: number; written: boolean };
            expect([relief.monate, relief.written]).toStrictEqual([2, false]);
            await runAction(
                'est_intake_haushalt',
                { ...common, kindIdnr: CHILD, getrenntGelebt: true, setEntlastung: true },
                RUN,
            );
            await runAction(
                'est_intake_kinderbetreuung',
                { ...common, kindIdnr: CHILD, hatKosten: true, betragGesamt: 100, abzug: 'ich' },
                RUN,
            );
            await runAction('est_intake_lohnersatz', { ...common, hatLohnersatz: true, erhalten: 99 }, RUN);
            expect(readFileSync(made.path, 'utf8')).toBe(before);
        });

        await it('keeps the further children on file when an answer does not name them', async () => {
            useDemo();
            await runAction(
                'est_intake_entlastung',
                { entityId: 'privat', year: 2025, alleinstehendMitKind: true, weitereKinder: 2, kindIdnr: CHILD },
                RUN,
            );
            await runAction(
                'est_intake_haushalt',
                {
                    entityId: 'privat',
                    year: 2025,
                    kindIdnr: CHILD,
                    getrenntGelebt: true,
                    getrenntAb: '2025-07',
                    setEntlastung: true,
                },
                RUN,
            );
            expect(reliefOnDisk().monate).toBe(6);
            expect(reliefOnDisk().weitere_kinder).toBe(2);
        });

        await it('writes the wage replacement, and refuses an answer without an amount', async () => {
            useDemo();
            const write = (input: Record<string, unknown>) =>
                runAction('est_intake_lohnersatz', { entityId: 'privat', year: 2025, ...input }, RUN);
            const answer = (await write({ hatLohnersatz: true, erhalten: 500, zurueckgezahlt: 700 })) as {
                written: boolean;
            };
            expect(answer.written).toBe(true);
            const est = entityOnDisk('privat').est as {
                jahre: Array<{ jahr: number; lohnersatz: { erhalten: number; zurueckgezahlt: number } }>;
            };
            expect(est.jahre.find((j) => j.jahr === 2025)?.lohnersatz).toStrictEqual({
                erhalten: 500,
                zurueckgezahlt: 700,
            });
            await expect(write({ hatLohnersatz: true })).rejects.toThrow('erhalten');
        });

        await it('writes the check sheet of a form with its path and size', async () => {
            useDemo();
            const outputPath = join(dir, 'sheet.pdf');
            const answer = (await runAction(
                'write_pruefblatt',
                { form: 'ustva', entityId: 'gbr', year: 2025, month: 2, outputPath },
                RUN,
            )) as { path: string; size: number };
            expect(existsSync(answer.path)).toBe(true);
            expect(answer.size).toBeGreaterThan(0);
        });
    });
};

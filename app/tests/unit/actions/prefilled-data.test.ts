/** Fetching what others reported about a person, from the PIN to the proposals. ERiC is a fake. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { acknowledgePrivacy } from '../../../src/core/actions/elster/privacy-ack.ts';
import type { EricStatus } from '../../../src/core/actions/elster/eric-status.ts';
import { fetchPrefilledData, listPrefilledData, prefilledEricDeps } from '../../../src/core/actions/prefilled-data.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { type FixtureEntity, writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { benefits, listingAnswer, pickupAnswer, wageStatement } from '../../helpers/prefilled-fixture.ts';

const YEAR = new Date().getFullYear() - 1;
const ASK = { entityId: 'privat', year: YEAR, pin: '123456' };

const person = (id: string, over: Record<string, unknown> = {}): FixtureEntity => ({
    id,
    kind: 'privat',
    est: {
        entity_id: id,
        hersteller_id: '12345',
        person: { name: 'Erika Musterfrau', steuer_id: '11111111111' },
        ...over,
    },
});
const business: FixtureEntity = {
    id: 'firma',
    elster: { tax_number: '18/815/08153', period: { year: 2026, quarter: 1 }, keystore_path: '/certificates/firm.pfx' },
};

const refused = async (input = ASK): Promise<string> => {
    try {
        await fetchPrefilledData(input);
        return '';
    } catch (err) {
        return (err as Error).message;
    }
};

export default async () => {
    await describe('data others reported about a person', async () => {
        let dir = '';
        let manifestDir = '';
        const previous = { ...prefilledEricDeps };
        const sent: { xml: string; keystore: string; pin: string }[] = [];
        /** What ELSTER has: by id its kind, its hash and the receipt. */
        let there: Record<string, { kind: string; hash: string; xml?: string }> = {};
        let failure = '';
        let plugins: string[] = [];

        const workspace = (...entities: FixtureEntity[]) => {
            if (manifestDir) rmSync(manifestDir, { recursive: true, force: true });
            const written = writeManifestFixture({ entities });
            manifestDir = written.dir;
            vi.stubEnv('STEUER_WORKSPACE', written.path);
        };
        const answerTo = (xml: string): string => {
            const ids = [...xml.matchAll(/<Abholung id="([^"]+)"/g)].map((m) => m[1]);
            if (ids.length > 0)
                return pickupAnswer(Object.fromEntries(ids.map((id) => [id, there[id].xml && `b64:${id}`])));
            return listingAnswer(...Object.entries(there).map(([id, r]) => ({ id, ...r })));
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-prefilled-'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', dir);
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            vi.stubEnv('XDG_DATA_HOME', dir);
            workspace(person('privat'), business);
            acknowledgePrivacy();
            sent.length = 0;
            failure = '';
            plugins = ['checkElsterDatenabholung'];
            there = {
                wages: { kind: 'VaSt_LStB', hash: 'h1', xml: wageStatement() },
                me: { kind: 'VaSt_Pers1', hash: 'h2', xml: '<VaSt_Pers1/>' },
            };
            prefilledEricDeps.status = async () => ({ available: true, plugins }) as unknown as EricStatus;
            prefilledEricDeps.load = async () => ({
                validateXml: () => ({ valid: true, returnCode: 0, hinweise: '', fehler: '', rawXml: '' }),
                sendXml: (xml, _form, { keystorePath, pin }) => {
                    sent.push({ xml, keystore: keystorePath, pin });
                    return {
                        ok: !failure,
                        returnCode: failure ? 610101292 : 0,
                        testMode: false,
                        transferticket: '',
                        serverantwortXml: failure ? `<A><Text>${failure}</Text></A>` : answerTo(xml),
                        rueckgabeXml: '',
                        hinweise: '',
                        fehler: '',
                    };
                },
                decodeData: (data) => there[data.replace('b64:', '')].xml!,
            });
        });
        afterEach(async () => {
            Object.assign(prefilledEricDeps, previous);
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
            rmSync(manifestDir, { recursive: true, force: true });
            manifestDir = '';
        });

        await it('fetches the receipts and proposes their values', async () => {
            const data = await fetchPrefilledData(ASK);
            expect(data.receipts.map((r) => r.issuer)).toStrictEqual(['Beispiel GmbH & Co. KG']);
            expect(data.proposals[0]).toStrictEqual({ field: 'bruttoarbeitslohn', current: null, proposed: 42000.5 });
            expect(listPrefilledData('privat', YEAR)).toStrictEqual(data);
            // The certificate is the one of the business the person runs alone.
            expect(sent.map((s) => [s.keystore, s.pin])).toStrictEqual([
                ['/certificates/firm.pfx', '123456'],
                ['/certificates/firm.pfx', '123456'],
            ]);
            // Who the person is stays with ELSTER.
            expect(sent[1].xml).not.toContain('id="me"');
        });

        await it('fetches only what is new, and forgets what ELSTER withdrew', async () => {
            await fetchPrefilledData(ASK);
            there = { wages: there.wages, benefit: { kind: 'VaSt_LErsL', hash: 'h3', xml: benefits('500.00') } };
            sent.length = 0;
            const data = await fetchPrefilledData(ASK);
            expect(data.receipts.map((r) => r.kind)).toStrictEqual(['VaSt_LErsL', 'VaSt_LStB']);
            expect(sent[1].xml).not.toContain('id="wages"');

            there = { corrected: { kind: 'VaSt_LStB', hash: 'h4', xml: wageStatement({ gross: '40000.00' }) } };
            const { receipts, proposals } = await fetchPrefilledData(ASK);
            expect([receipts.length, proposals[0].proposed]).toStrictEqual([1, 40000]);
        });

        await it('says when ELSTER has nothing', async () => {
            there = {};
            const data = await fetchPrefilledData(ASK);
            expect([data.receipts.length, data.fetchedAt, sent.length]).toStrictEqual([0, null, 1]);
        });

        await it('says when a receipt could not be handed out', async () => {
            there.gone = { kind: 'VaSt_KRV', hash: 'h5' };
            const { receipts, notes } = await fetchPrefilledData(ASK);
            expect(receipts.length).toBe(1);
            expect(notes.at(-1)).toBe('ELSTER named 1 more that could not be fetched.');
        });

        await it('gives the words of ELSTER and what the certificate needs, and keeps what was there', async () => {
            await fetchPrefilledData(ASK);
            failure = 'Keine Berechtigung.';
            const message = await refused();
            expect(message).toContain('Keine Berechtigung.');
            expect(message).toContain('registered with the tax ID');
            expect(listPrefilledData('privat', YEAR).receipts.length).toBe(1);
        });

        await it('refuses before ELSTER is asked', async () => {
            expect(await refused({ ...ASK, year: YEAR - 5 })).toContain('last 4 years');
            plugins = ['checkUStVA_2026'];
            expect(await refused()).toContain('checkElsterDatenabholung');
            workspace(person('privat'));
            expect(await refused()).toContain('No certificate path');
            // Whose business it is stays open with two people.
            workspace(person('privat'), person('partner'), business);
            expect(await refused()).toContain('No certificate path');
            workspace(person('privat', { person: { name: 'Erika Musterfrau' } }), business);
            expect(await refused()).toContain('tax ID');
            expect(sent.length).toBe(0);
        });

        await it('lets an agent read the data and leaves the fetching to the person', async () => {
            expect(CATALOG.fetch_prefilled_data.personOnly).toBe(true);
            expect(CATALOG.list_prefilled_data.effects).toBe('read');
        });
    });
};

/** The requests for what others reported to the tax administration, and what is read from the receipts. */
import { describe, expect, it } from '@gjsify/unit';

import type { EstJahr } from '../../../src/core/config/schema/est.ts';
import { valuesFromProposals, proposePrefilled, viewReceipt } from '../../../src/core/elster/prefilled-receipt.ts';
import {
    buildReceiptPickup,
    buildReceiptQuery,
    parseReceiptListing,
    parseReceiptPickup,
} from '../../../src/core/elster/prefilled-xml.ts';
import { benefits, insurance, listingAnswer, pickupAnswer, wageStatement } from '../../helpers/prefilled-fixture.ts';

const REQUEST = { idNumber: '11111111111', year: 2025, herstellerId: '12345', datenLieferant: 'Erika Musterfrau' };
const ID = 'vb3036bnv4cpx523cohjzjf3bkzkpw5f';
const wages = (over?: Parameters<typeof wageStatement>[0]) => ({ kind: 'VaSt_LStB', xml: wageStatement(over) });
const year = (over: Record<string, unknown> = {}) => ({ jahr: 2025, ...over }) as unknown as EstJahr;
const values = (receipts: { kind: string; xml: string }[], entered?: EstJahr) =>
    Object.fromEntries(proposePrefilled(receipts, entered).proposals.map((p) => [p.field, p.proposed]));

export default async () => {
    await describe('fetching prefilled data', async () => {
        await it('asks for a year without a test mark, which would ask about a test account', async () => {
            const xml = buildReceiptQuery(REQUEST);
            expect(xml).toContain('<Verfahren>ElsterDatenabholung</Verfahren>');
            expect(xml).toContain('<Empfaenger id="L">CS</Empfaenger>');
            expect(xml).toContain('<Anfrage idnr="11111111111" veranlagungsjahr="2025"/>');
            expect(xml).not.toContain('Testmerker');
        });

        await it('asks for each receipt in a block of its own', async () => {
            const xml = buildReceiptPickup(REQUEST, [ID, 'other']);
            expect(xml.match(/<Nutzdatenblock>/g)?.length).toBe(2);
            expect(xml).toContain('<NutzdatenTicket>2</NutzdatenTicket>');
            expect(xml).toContain('<Abholung id="other" idnr="11111111111" veranlagungsjahr="2025"/>');
        });

        await it('reads the list and the receipts', async () => {
            const listing = parseReceiptListing(listingAnswer({ id: ID, kind: 'VaSt_LStB', hash: 'h' }));
            expect(listing).toStrictEqual([{ id: ID, kind: 'VaSt_LStB', version: '202501', hash: 'h' }]);
            expect(parseReceiptListing(listingAnswer())).toStrictEqual([]);
            const found = parseReceiptPickup(pickupAnswer({ a: 'MIAGCSqG', b: undefined }));
            expect([...found]).toStrictEqual([['a', 'MIAGCSqG']]);
        });
    });

    await describe('what a receipt says', async () => {
        await it('shows a wage statement without who it is about', async () => {
            const view = viewReceipt({ id: ID, ...wages() });
            expect([view.title, view.issuer]).toStrictEqual(['Wage statement', 'Beispiel GmbH & Co. KG']);
            const line = (label: string) => view.lines.find((l) => l.label === label)?.value;
            expect(line('Gross wages')).toBe('42.000,50 €');
            expect(line('Until')).toBe('31.12.');
            expect(JSON.stringify(view).includes('11111111111') || JSON.stringify(view).includes('Musterfrau')).toBe(
                false,
            );
        });

        await it('shows what an insurer reported with its months, also a kind it does not know', async () => {
            const view = viewReceipt({ id: ID, kind: 'VaSt_KRV', xml: insurance });
            expect(view.issuer).toBe('Beispiel Krankenkasse');
            expect(view.lines).toStrictEqual([
                { label: 'Insured person', value: 'Max' },
                {
                    label: 'Health insurance, basic cover without sick pay',
                    value: '1.200,00 € (01.2025–12.2025)',
                },
                { label: 'Amount (99)', value: '5,00 €' },
            ]);
        });

        await it('shows a receipt of a kind nobody knows yet', async () => {
            const xml = '<VaSt_NEU><Neues>12.00</Neues><Beginn>20250131</Beginn></VaSt_NEU>';
            expect(viewReceipt({ id: ID, kind: 'VaSt_NEU', xml })).toStrictEqual({
                id: ID,
                kind: 'VaSt_NEU',
                title: 'VaSt_NEU',
                issuer: null,
                lines: [
                    { label: 'Neues', value: '12,00 €' },
                    { label: 'From', value: '31.01.2025' },
                ],
            });
        });
    });

    await describe('what is proposed for the income tax data', async () => {
        await it('takes the wages, the taxes and the contributions', async () => {
            expect(values([wages()])).toStrictEqual({
                bruttoarbeitslohn: 42000.5,
                steuerklasse: 1,
                lohnsteuer: 6100,
                kirchensteuer: 549,
                rv_arbeitnehmer: 3906,
                rv_arbeitgeber_steuerfrei: 3906,
                kv_basis: 3591,
                pv_basis: 966,
                av_arbeitnehmer: 546,
            });
        });

        await it('adds up several statements and takes the last tax class of the year', async () => {
            const both = [
                wages({ since: '0107', taxClass: '3', gross: '1000.25' }),
                wages({ since: '1502', taxClass: '1' }),
            ];
            const found = values(both);
            expect([found.bruttoarbeitslohn, found.steuerklasse, found.lohnsteuer]).toStrictEqual([43000.75, 3, 12200]);
        });

        await it('says only what differs from the entry', async () => {
            const entered = year({ bruttoarbeitslohn: 42000.5, steuerklasse: 4, lohnsteuer: 6100, kirchensteuer: 549 });
            const [first] = proposePrefilled([wages()], entered).proposals;
            expect(first).toStrictEqual({ field: 'steuerklasse', current: 4, proposed: 1 });
        });

        await it('leaves a job with tax class VI to the person', async () => {
            const { proposals, notes } = proposePrefilled([wages(), wages({ taxClass: '6' })], undefined);
            expect(proposals).toStrictEqual([]);
            expect(notes[0]).toContain('tax class VI');
        });

        await it('does not take contributions the employer subsidised', async () => {
            const receipt = wages({ reason: '<StFreiGeKrankVers>1200.00</StFreiGeKrankVers>' });
            const { notes } = proposePrefilled([receipt], undefined);
            const found = values([receipt]);
            expect([found.kv_basis, found.pv_basis, found.rv_arbeitnehmer]).toStrictEqual([undefined, undefined, 3906]);
            expect(notes[0]).toContain('subsidy');
        });

        await it('names what it does not take over', async () => {
            const { notes } = proposePrefilled(
                [wages({ reason: '<KurzArbGeld>300.00</KurzArbGeld>' }), { kind: 'VaSt_KRV', xml: insurance }],
                undefined,
            );
            expect(notes).toStrictEqual([
                'Also on the wage statement and not taken over: Short-time work and similar benefits.',
                'Please enter by hand what you need of: Health and nursing care insurance.',
            ]);
        });

        await it('tells benefits received from those paid back', async () => {
            const receipt = { kind: 'VaSt_LErsL', xml: benefits('3600.00', '-250.50', '100.00') };
            expect(values([receipt])).toStrictEqual({ erhalten: 3700, zurueckgezahlt: 250.5 });
            // What the person entered about a repayment stays when nobody reported one.
            const entered = year({ lohnersatz: { erhalten: 0, zurueckgezahlt: 80 } });
            const { proposals } = proposePrefilled([{ kind: 'VaSt_LErsL', xml: benefits('3600.00') }], entered);
            expect(valuesFromProposals(proposals, entered)).toStrictEqual({
                lohnersatz: { erhalten: 3600, zurueckgezahlt: 80 },
            });
        });

        await it('writes only what was picked', async () => {
            const { proposals } = proposePrefilled([wages()], undefined);
            const picked = proposals.filter((p) => ['lohnsteuer', 'kv_basis'].includes(p.field));
            expect(valuesFromProposals(picked, year())).toStrictEqual({
                lohnsteuer: 6100,
                vorsorge: { kv_basis: 3591 },
            });
            // A year without its gross wages cannot be kept.
            expect(() => valuesFromProposals(picked, undefined)).toThrow('gross wages');
        });
    });
};

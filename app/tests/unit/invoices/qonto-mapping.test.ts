import { describe, it, expect } from '@gjsify/unit';

import { buildCancellation, creditNoteProblem, qontoDetail } from '../../../src/core/invoices/qonto-mapping.ts';
import { qontoInvoice } from '../../helpers/qonto-fake.ts';

const line = (value: string, vat_rate: string, over = {}) => ({
    title: 'Zeile',
    quantity: '1',
    unit_price: { value, currency: 'EUR' },
    vat_rate,
    ...over,
});

export default async () => {
    await describe('qontoDetail', async () => {
        await it('gives the items, the sums and the recipient', async () => {
            const d = qontoDetail(qontoInvoice());
            expect(d.items).toStrictEqual([
                {
                    title: 'Beratung',
                    description: null,
                    quantity: 2,
                    unit: 'Std',
                    unitPrice: 100,
                    vatRate: 0.19,
                    net: 200,
                },
            ]);
            expect(d.totals).toStrictEqual({
                net: 200,
                vat: 38,
                gross: 238,
                byRate: [{ rate: 0.19, net: 200, vat: 38 }],
            });
            expect(d.recipient?.name).toBe('Demo Kunde');
            expect(d.recipient?.email).toBe('kunde@example.org');
            expect(d.recipient?.city).toBe('Cuxhaven');
            expect(d.paidOn).toBe(null);
        });

        await it('applies percentage discounts to the lines and to the amounts per rate', async () => {
            const d = qontoDetail(
                qontoInvoice({
                    items: [
                        line('100.00', '0.19', { discount: { type: 'percentage', value: '0.1' } }),
                        line('50.00', '0.07'),
                    ],
                    discount: { type: 'percentage', value: '0.2' },
                    total_amount: { value: '128.48', currency: 'EUR' },
                    vat_amount: { value: '16.48', currency: 'EUR' },
                }),
            );
            expect(d.items.map((i) => i.net)).toStrictEqual([90, 50]);
            expect(d.totals.byRate).toStrictEqual([
                { rate: 0.19, net: 72, vat: 13.68 },
                { rate: 0.07, net: 40, vat: 2.8 },
            ]);
        });

        await it('names the payment day and the credit note', async () => {
            const d = qontoDetail(
                qontoInvoice({ status: 'paid', paid_at: '2026-03-10T17:58:30+02:00', credit_notes_ids: ['cn-9'] }),
            );
            expect(d.paidOn).toBe('2026-03-10');
            expect(d.cancelledById).toBe('cn-9');
        });
    });

    await describe('buildCancellation', async () => {
        await it('mirrors every line with the opposite quantity', async () => {
            const body = buildCancellation(
                qontoInvoice({
                    items: [
                        line('100.00', '0.19', {
                            quantity: '1.5',
                            description: 'März',
                            discount: { type: 'percentage', value: '0.1', amount: { value: '15.00', currency: 'EUR' } },
                        }),
                        line('10.00', '0', { quantity: '-1', vat_exemption_reason: 'S19' }),
                    ],
                }),
                { issueDate: '2026-04-01', reason: ' Doppelt gestellt ' },
            );
            expect(body).toStrictEqual({
                invoice_id: 'inv-1',
                issue_date: '2026-04-01',
                currency: 'EUR',
                reason: 'Doppelt gestellt',
                items: [
                    {
                        title: 'Zeile',
                        description: 'März',
                        quantity: '-1.5',
                        unit_price: { value: '100.00', currency: 'EUR' },
                        vat_rate: '0.19',
                        discount: { type: 'percentage', value: '0.1' },
                    },
                    {
                        title: 'Zeile',
                        quantity: '1',
                        unit_price: { value: '10.00', currency: 'EUR' },
                        vat_rate: '0',
                        vat_exemption_reason: 'S19',
                    },
                ],
            });
        });

        await it('names the invoice when no reason is given, and refuses a reason Qonto would cut', async () => {
            expect(buildCancellation(qontoInvoice(), { issueDate: '2026-04-01' }).reason).toBe(
                'Storno der Rechnung RE-0001',
            );
            expect(() =>
                buildCancellation(qontoInvoice(), { issueDate: '2026-04-01', reason: 'x'.repeat(501) }),
            ).toThrow();
        });

        await it('refuses what cannot be cancelled exactly', async () => {
            const refused = [
                qontoInvoice({ status: 'draft' }),
                qontoInvoice({ status: 'paid' }),
                qontoInvoice({ status: 'canceled' }),
                qontoInvoice({ credit_notes_ids: ['cn-1'] }),
                qontoInvoice({ invoice_type: 'partial' }),
                qontoInvoice({ invoice_type: 'deposit' }),
                qontoInvoice({ items: [] }),
                qontoInvoice({ discount: { type: 'absolute', value: '10.00' } }),
                qontoInvoice({ items: [line('5.00', '0.19', { discount: { type: 'absolute', value: '1' } })] }),
                qontoInvoice({ stamp_duty_amount: '2.00' }),
                qontoInvoice({ withholding_tax: { rate: '0.2' } }),
                qontoInvoice({ payment_methods: [{ type: 'direct_debit' }] }),
            ];
            expect(refused.map((inv) => creditNoteProblem(inv) !== null)).toStrictEqual(refused.map(() => true));
            expect(creditNoteProblem(qontoInvoice())).toBe(null);
        });
    });
};

import { describe, it, expect } from '@gjsify/unit';

import type { InvoiceMailRecord, TimeEntry } from '@steuererklaerung/store';

import { zahlungenZuRechnungen } from '../../../src/core/actions/forderungen.ts';
import type { Forderungen, OffenerPosten } from '../../../src/core/invoices/forderungen.ts';
import {
    overviewDrafts,
    overviewInvoices,
    sendingsByInvoice,
    unbilledWork,
} from '../../../src/core/invoices/overview.ts';
import type { OutgoingInvoiceSummary } from '../../../src/core/invoices/provider.ts';

// Invented data only.
const TODAY = '2026-10-09';
const SINCE = '2025-10-09';

const invoice = (over: Partial<OutgoingInvoiceSummary>): OutgoingInvoiceSummary => ({
    id: 'a',
    number: 'RE-0001',
    status: 'open',
    clientId: null,
    customerName: 'Muster GmbH',
    issueDate: '2026-09-01',
    dueDate: '2026-10-20',
    total: 100,
    currency: 'EUR',
    url: null,
    provider: 'self',
    ...over,
});

const mail = (over: Partial<InvoiceMailRecord>): InvoiceMailRecord => ({
    id: 1,
    entityId: 'demo',
    invoiceId: 'a',
    invoiceNumber: 'RE-0001',
    at: '2026-09-02T10:00:00.000Z',
    from: 'ich@example.org',
    to: ['kunde@example.org'],
    subject: 'Rechnung',
    messageId: null,
    result: 'sent',
    error: null,
    ...over,
});

const receivables = (over: Partial<Forderungen> = {}): Forderungen => ({
    heute: TODAY,
    posten: [],
    vermutlichBezahlt: [],
    ...over,
});

const entry = (over: Partial<TimeEntry>): TimeEntry => ({
    id: 't1',
    entityId: 'demo',
    contactId: 'c1',
    project: 'Website',
    projectId: null,
    description: null,
    startedAt: '2026-09-10T08:00:00',
    endedAt: '2026-09-10T09:00:00',
    durationSeconds: 3600,
    billable: true,
    invoiceId: null,
    source: 'manual',
    externalId: null,
    note: null,
    createdAt: '2026-09-10T09:00:00',
    updatedAt: '2026-09-10T09:00:00',
    ...over,
});

export default async () => {
    await describe('invoices overview: sendings', async () => {
        await it('puts an unpaid invoice without a sending first, a sent one after it', async () => {
            const rows = overviewInvoices(
                [
                    invoice({ id: 'sent', number: 'RE-0002', dueDate: '2026-09-15' }),
                    invoice({ id: 'never', number: 'RE-0001' }),
                ],
                receivables(),
                sendingsByInvoice([mail({ invoiceId: 'sent' })]),
                SINCE,
            );
            expect(rows.map((r) => [r.id, r.neverSent, r.send.state])).toStrictEqual([
                ['never', true, 'none'],
                ['sent', false, 'sent'],
            ]);
            expect(rows[1].send.to).toStrictEqual(['kunde@example.org']);
            expect(rows[1].payment).toBe('overdue');
            expect(rows[1].daysOverdue).toBe(24);
        });

        await it('a failed attempt is not a sending, and does not undo an earlier one', async () => {
            const failed = mail({ result: 'failed', error: 'SMTP 550', at: '2026-09-05T10:00:00.000Z' });
            const row = (attempts: InvoiceMailRecord[]) =>
                overviewInvoices([invoice({})], receivables(), sendingsByInvoice(attempts), SINCE)[0];
            expect(row([failed]).send.state).toBe('failed');
            expect(row([failed]).send.error).toBe('SMTP 550');
            expect(row([failed]).neverSent).toBe(true);
            expect(row([failed, mail({})]).send.state).toBe('sent');
            expect(row([failed, mail({})]).neverSent).toBe(false);
        });

        await it('a paid invoice without a sending is no task', async () => {
            const [row] = overviewInvoices([invoice({ status: 'paid' })], receivables(), sendingsByInvoice([]), SINCE);
            expect(row.neverSent).toBe(false);
            expect(row.outstanding).toBe(null);
        });
    });

    await describe('invoices overview: payment', async () => {
        await it('an invoice the bank shows as paid is flagged, not owed and not unsent', async () => {
            const [row] = overviewInvoices(
                [invoice({ status: 'unpaid', dueDate: '2026-01-01' })],
                receivables({ vermutlichBezahlt: [{ rechnungId: 'a', nummer: 'RE-0001', kunde: 'x', brutto: 100 }] }),
                sendingsByInvoice([]),
                SINCE,
            );
            expect(row.payment).toBe('presumably_paid');
            expect(row.outstanding).toBe(null);
            expect(row.daysOverdue).toBe(null);
            expect(row.neverSent).toBe(false);
        });

        await it('a partial payment leaves the rest owed', async () => {
            const [row] = overviewInvoices(
                [invoice({})],
                receivables({ posten: [{ rechnungId: 'a', offen: 40 } as OffenerPosten] }),
                sendingsByInvoice([]),
                SINCE,
            );
            expect(row.outstanding).toBe(40);
        });

        await it('keeps an old unpaid invoice, drops old paid ones, cancelled ones, credit notes and drafts', async () => {
            const rows = overviewInvoices(
                [
                    invoice({ id: 'old-open', issueDate: '2023-01-01' }),
                    invoice({ id: 'old-paid', issueDate: '2023-01-01', status: 'paid' }),
                    invoice({ id: 'new-paid', status: 'paid' }),
                    invoice({ id: 'cancelled', status: 'canceled' }),
                    invoice({ id: 'credit', total: -100 }),
                    invoice({ id: 'draft', status: 'draft' }),
                ],
                receivables(),
                sendingsByInvoice([]),
                SINCE,
            );
            expect(rows.map((r) => r.id)).toStrictEqual(['old-open', 'new-paid']);
        });

        await it('a credit that is exactly the sum of the invoices it names pays each of them', async () => {
            const rows = [
                { id: 'a', number: 'RE-2026-0001', gross: 119.1 },
                { id: 'b', number: 'RE-2026-0002', gross: 80.2 },
            ].map((r) => ({
                ...r,
                customer: null,
                currency: 'EUR',
                issueDate: null,
                dueDate: null,
                status: 'open',
                paidOn: null,
            }));
            const pay = (amount: number) =>
                zahlungenZuRechnungen(rows, [
                    { bookingDate: '2026-04-02', amount, purpose: 'RE-2026-0001 und RE-2026-0002' },
                ]).map((z) => [z.rechnungId, z.amount]);
            expect(pay(199.3)).toStrictEqual([
                ['a', 119.1],
                ['b', 80.2],
            ]);
            expect(pay(199.29)).toStrictEqual([]);
        });
    });

    await describe('invoices overview: still to bill', async () => {
        await it('lists the drafts, oldest first', async () => {
            const rows = overviewDrafts([
                invoice({ id: 'new', status: 'draft', issueDate: '2026-10-01' }),
                invoice({ id: 'open' }),
                invoice({ id: 'old', status: 'draft', issueDate: '2026-02-01' }),
            ]);
            expect(rows.map((r) => r.id)).toStrictEqual(['old', 'new']);
        });

        await it('groups open time by customer and project, longest-waiting first', async () => {
            const projects = [{ id: 'p1', name: 'Relaunch', contactId: 'c2' }];
            const work = unbilledWork(
                [
                    entry({ id: '1', startedAt: '2026-09-10T08:00:00' }),
                    entry({ id: '2', startedAt: '2026-09-12T08:00:00', project: 'website ', durationSeconds: 1800 }),
                    entry({ id: '3', startedAt: '2026-08-01T08:00:00', projectId: 'p1', contactId: null }),
                    entry({ id: '4', startedAt: '2026-09-20T08:00:00', contactId: null, project: 'Notiz' }),
                ],
                projects,
                new Map([
                    ['c1', 'Muster GmbH'],
                    ['c2', 'Beispiel AG'],
                ]),
            );
            expect(work.map((w) => [w.customer, w.project, w.entries, w.seconds, w.from, w.to])).toStrictEqual([
                ['Beispiel AG', 'Relaunch', 1, 3600, '2026-08-01', '2026-08-01'],
                ['Muster GmbH', 'Website', 2, 5400, '2026-09-10', '2026-09-12'],
                [null, 'Notiz', 1, 3600, '2026-09-20', '2026-09-20'],
            ]);
        });
    });
};

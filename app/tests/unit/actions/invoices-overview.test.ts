import { describe, it, expect, beforeEach, afterEach } from '@gjsify/unit';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { recordInvoiceMail, upsertAccount } from '@steuererklaerung/store';

import { loadInvoicesOverview } from '../../../src/core/actions/invoices/overview.ts';
import { withLedger } from '../../../src/core/actions/ledger-scope.ts';
import { addTimeEntry } from '../../../src/core/actions/time.ts';
import { reserveTimeForDraft } from '../../../src/core/actions/time-invoice.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { FakeQonto, qontoInvoice } from '../../helpers/qonto-fake.ts';

const TODAY = '2026-10-09';

export default async () => {
    await describe('the invoices overview of an entity (Qonto faked)', async () => {
        let dir = '';
        let path = '';
        let qonto: FakeQonto;
        const before: Record<string, string | undefined> = {};

        beforeEach(() => {
            const schedule = (id: string, nextDueDate: string, status = 'active') => ({
                id,
                customer: { name: `Kunde ${id}` },
                items: [{ title: 'Hosting', unitPrice: 100 }],
                intervalMonths: 12,
                nextPeriod: { start: nextDueDate, end: '2027-12-31' },
                nextDueDate,
                status,
            });
            const made = writeManifestFixture({
                entities: [
                    {
                        id: 'demo',
                        accounts: ['qonto:demo*'],
                        invoicing: { type: 'qonto' },
                        recurring: [
                            schedule('spaeter', '2027-05-01'),
                            schedule('ueberfaellig', '2026-08-01'),
                            schedule('pausiert', '2026-08-01', 'paused'),
                        ],
                    },
                    { id: 'ohne-konto', invoicing: { type: 'qonto' } },
                ],
            });
            dir = made.dir;
            path = made.path;
            for (const key of ['LEDGER_DB_PATH', 'TRANSACTIONS_DATA_DIR']) before[key] = process.env[key];
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions');
            qonto = new FakeQonto([
                qontoInvoice({ id: 'never', number: 'RE-0001' }),
                qontoInvoice({ id: 'sent', number: 'RE-0002' }),
                qontoInvoice({ id: 'banked', number: 'RE-0003' }),
                qontoInvoice({ id: 'draft', number: '', status: 'draft' }),
            ]);
            qonto.install();
        });
        afterEach(() => {
            qonto.uninstall();
            for (const [key, value] of Object.entries(before)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
            rmSync(dir, { recursive: true, force: true });
        });

        await it('says what was sent, what is due, what to bill and what the bank already paid', async () => {
            withLedger((db) =>
                recordInvoiceMail(db, {
                    entityId: 'demo',
                    invoiceId: 'sent',
                    invoiceNumber: 'RE-0002',
                    at: '2026-03-02T10:00:00.000Z',
                    from: '',
                    to: ['kunde@example.org'],
                    subject: 'Rechnung',
                    messageId: null,
                    result: 'sent',
                    error: null,
                }),
            );
            const total = Number(qontoInvoice({}).total_amount?.value);
            upsertAccount('qonto:demo-main', [
                {
                    id: 'tx-1',
                    source: 'qonto',
                    accountKey: 'qonto:demo-main',
                    bookingDate: '2026-03-20',
                    amount: total,
                    currency: 'EUR',
                    counterparty: 'Demo Kunde',
                    purpose: 'Rechnung RE-0003',
                },
            ]);
            const time = (project: string) =>
                addTimeEntry({
                    entityId: 'demo',
                    project,
                    startedAt: '2026-09-01T08:00:00',
                    endedAt: '2026-09-01T10:00:00',
                });
            time('Website');
            reserveTimeForDraft('demo', 'draft', [time('Im Entwurf').id]);

            const o = await loadInvoicesOverview('demo', { today: TODAY, path });
            const byId = new Map(o.issued?.invoices.map((i) => [i.id, i]));
            expect(byId.get('never')?.neverSent).toBe(true);
            expect(byId.get('sent')?.neverSent).toBe(false);
            expect(byId.get('sent')?.send.to).toStrictEqual(['kunde@example.org']);
            expect(byId.get('banked')?.payment).toBe('presumably_paid');
            expect(o.issued?.totals.neverSent).toBe(1);
            expect(o.issued?.totals.presumablyPaid).toBe(1);
            expect(o.issued?.totals.open).toStrictEqual({ count: 2, amount: 2 * total });
            expect(o.issued?.drafts.map((d) => d.id)).toStrictEqual(['draft']);
            expect(o.issued?.sendNote).toContain('Qonto');
            expect(o.recurring.map((r) => [r.id, r.status])).toStrictEqual([
                ['ueberfaellig', 'overdue'],
                ['spaeter', 'upcoming'],
            ]);
            expect(o.unbilled.map((w) => [w.project, w.seconds])).toStrictEqual([['Website', 7200]]);
            expect(qonto.writes.length).toBe(0);
        });

        await it('still answers the local parts when the back-end cannot be read', async () => {
            const o = await loadInvoicesOverview('demo', {
                today: TODAY,
                path,
                listInvoices: async () => {
                    throw new Error('Qonto antwortet nicht');
                },
            });
            expect(o.issued).toBe(null);
            expect(o.issuedProblem).toBe('Qonto antwortet nicht');
            expect(o.recurring.length).toBe(2);

            const blocked = await loadInvoicesOverview('ohne-konto', { today: TODAY, path });
            expect(blocked.issued).toBe(null);
            expect(blocked.issuedProblem).toContain('ohne-konto');
            expect(qonto.calls.length).toBe(0);
        });

        await it('refuses an entity that does not exist', async () => {
            let message = '';
            await loadInvoicesOverview('gibt-es-nicht', { path }).catch((err: unknown) => {
                message = String(err);
            });
            expect(message).toContain('gibt-es-nicht');
        });
    });
};

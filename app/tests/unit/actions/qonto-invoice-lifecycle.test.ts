import { describe, it, expect, beforeEach, afterEach } from '@gjsify/unit';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

import { upsertAccount, type UnifiedTransaction } from '@steuererklaerung/store';

import { readOutgoingInvoice } from '../../../src/core/actions/invoices/invoice-read.ts';
import {
    cancelOutgoingInvoice,
    deleteOutgoingInvoiceDraft,
    getOutgoingInvoice,
    getOutgoingInvoiceXml,
    markOutgoingInvoicePaid,
} from '../../../src/core/actions/outgoing-invoices.ts';
import { qontoCancelInvoice, qontoSendInvoice } from '../../../src/core/actions/qonto.ts';
import { localDay } from '../../../src/core/lib/dates.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';
import { FakeQonto, qontoInvoice } from '../../helpers/qonto-fake.ts';

const mail = { sendTo: 'kunde@example.org', subject: 'Rechnung RE-0001' };

async function messageOf(run: () => Promise<unknown>): Promise<string> {
    try {
        await run();
        return '';
    } catch (err) {
        return err instanceof Error ? err.message : String(err);
    }
}

export default async () => {
    await describe('the lifecycle of a Qonto invoice (Qonto faked)', async () => {
        let dir = '';
        let path = '';
        let qonto: FakeQonto;
        const before: Record<string, string | undefined> = {};

        const start = (...invoices: Parameters<typeof qontoInvoice>[0][]) => {
            qonto = new FakeQonto(invoices.map((over) => qontoInvoice(over)));
            qonto.install();
        };
        const credit = (id: string, amount: number, bookingDate: string): UnifiedTransaction => ({
            id,
            source: 'qonto',
            accountKey: 'qonto:demo-main',
            bookingDate,
            amount,
            currency: 'EUR',
            counterparty: 'Demo Kunde',
        });

        beforeEach(() => {
            const made = writeManifestFixture({
                entities: [
                    { id: 'demo', accounts: ['qonto:demo*'], invoicing: { type: 'qonto' } },
                    { id: 'own', accounts: ['camt:demo*'], invoicing: { type: 'self' } },
                ],
            });
            dir = made.dir;
            path = made.path;
            for (const key of ['LEDGER_DB_PATH', 'TRANSACTIONS_DATA_DIR']) before[key] = process.env[key];
            process.env.LEDGER_DB_PATH = join(dir, 'ledger.db');
            process.env.TRANSACTIONS_DATA_DIR = join(dir, 'transactions');
        });
        afterEach(() => {
            qonto.uninstall();
            for (const [key, value] of Object.entries(before)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
            rmSync(dir, { recursive: true, force: true });
        });

        await it('marks several invoices paid with one credit, on its booking date', async () => {
            start({}, { id: 'inv-2', number: 'RE-0002' });
            upsertAccount('qonto:demo-main', [credit('tx-1', 476, '2026-03-12')]);
            for (const id of ['inv-1', 'inv-2']) await markOutgoingInvoicePaid('demo', id, { txId: 'tx-1', path });
            expect(qonto.writes.map((c) => [c.path, c.body?.paid_at])).toStrictEqual([
                ['client_invoices/inv-1/mark_as_paid', '2026-03-12'],
                ['client_invoices/inv-2/mark_as_paid', '2026-03-12'],
            ]);
            for (const id of ['inv-1', 'inv-2']) {
                const detail = await getOutgoingInvoice('demo', id, path);
                expect([detail?.status, detail?.paidOn, detail?.paidTxId]).toStrictEqual([
                    'paid',
                    '2026-03-12',
                    'tx-1',
                ]);
            }
        });

        await it('refuses a transaction that is no credit of this entity, before Qonto is asked', async () => {
            start({});
            upsertAccount('qonto:demo-main', [credit('tx-out', -238, '2026-03-12')]);
            for (const txId of ['tx-out', 'tx-unknown'])
                expect(await messageOf(() => markOutgoingInvoicePaid('demo', 'inv-1', { txId, path }))).toContain(txId);
            expect(qonto.calls.length).toBe(0);
        });

        await it('refuses a date in the future and an invoice that is not open', async () => {
            start({}, { id: 'draft', status: 'draft' });
            expect(
                await messageOf(() => markOutgoingInvoicePaid('demo', 'inv-1', { paidAt: '2999-01-01', path })),
            ).toContain('future');
            expect(await messageOf(() => markOutgoingInvoicePaid('demo', 'draft', { path }))).toContain('open');
            expect(qonto.writes.length).toBe(0);
        });

        await it('leaves the date of a paid invoice alone unless one is given', async () => {
            start({ status: 'paid', paid_at: '2026-03-10T00:00:00+01:00' });
            expect((await markOutgoingInvoicePaid('demo', 'inv-1', { path })).paidOn).toBe('2026-03-10');
            expect(qonto.writes.length).toBe(0);
        });

        await it('previews a cancellation and books it only with confirm', async () => {
            start({});
            const preview = await qontoCancelInvoice('inv-1', { entityId: 'demo', path });
            expect(preview.cancelled).toBe(false);
            expect(qonto.writes.length).toBe(0);

            const done = await qontoCancelInvoice('inv-1', {
                entityId: 'demo',
                reason: 'Falscher Betrag',
                confirm: true,
                path,
            });
            expect(done.cancelled).toBe(true);
            expect('number' in done.creditNote && done.creditNote.number).toBe('GS-0001');
            expect(qonto.writes.length).toBe(1);
            expect(qonto.writes[0].path).toBe('credit_notes');
            expect(qonto.writes[0].body?.reason).toBe('Falscher Betrag');
            expect(qonto.writes[0].body?.issue_date).toBe(localDay());

            expect(await messageOf(() => cancelOutgoingInvoice('demo', 'inv-1', { path }))).toContain('credit note');
            expect(qonto.writes.length).toBe(1);
        });

        await it('names the credit note even when the invoice cannot be read again', async () => {
            start({});
            qonto.failReadsAfterWrite = true;
            const done = await qontoCancelInvoice('inv-1', { entityId: 'demo', confirm: true, path });
            expect([done.cancelled, 'number' in done.creditNote && done.creditNote.number]).toStrictEqual([
                false,
                'GS-0001',
            ]);
            expect(done.note).toContain('is booked');
        });

        await it('does not cancel for an entity with its own invoices', async () => {
            start({});
            expect(
                await messageOf(() => qontoCancelInvoice('inv-1', { entityId: 'own', confirm: true, path })),
            ).toContain('own');
            expect(qonto.calls.length).toBe(0);
        });

        await it('deletes a draft and nothing else', async () => {
            start({}, { id: 'draft', status: 'draft' });
            await deleteOutgoingInvoiceDraft('demo', 'draft', path);
            expect(qonto.invoices.has('draft')).toBe(false);
            expect(await messageOf(() => deleteOutgoingInvoiceDraft('demo', 'inv-1', path))).toContain('draft');
            expect(qonto.invoices.has('inv-1')).toBe(true);
        });

        await it('keeps every send in the mail history and names earlier ones in the preview', async () => {
            start({});
            const first = await qontoSendInvoice('inv-1', mail, { path });
            expect(first.alreadySent).toStrictEqual([]);
            const sent = await qontoSendInvoice('inv-1', mail, { confirm: true, path });
            expect([sent.sent, sent.logError]).toStrictEqual([true, null]);

            const again = await qontoSendInvoice('inv-1', mail, { path });
            expect(again.alreadySent?.map((m) => m.to)).toStrictEqual([['kunde@example.org']]);
            const invoice = await readOutgoingInvoice('demo', 'inv-1', path);
            expect(invoice?.mails.map((m) => [m.result, m.to[0], m.subject])).toStrictEqual([
                ['sent', 'kunde@example.org', 'Rechnung RE-0001'],
            ]);
            expect(invoice?.mailsNote).toContain('Qonto');
        });

        await it('refuses to send for an entity that does not use Qonto', async () => {
            start({});
            expect(
                await messageOf(() => qontoSendInvoice('inv-1', mail, { confirm: true, entityId: 'own', path })),
            ).toContain('own');
            expect(qonto.calls.length).toBe(0);
        });

        await it('records a refused send as failed', async () => {
            start({});
            qonto.failOn = '/send';
            expect((await messageOf(() => qontoSendInvoice('inv-1', mail, { confirm: true, path }))).length > 0).toBe(
                true,
            );
            const invoice = await readOutgoingInvoice('demo', 'inv-1', path);
            expect(invoice?.mails.map((m) => m.result)).toStrictEqual(['failed']);
        });

        await it('says why something is not possible', async () => {
            start({});
            expect(await messageOf(() => getOutgoingInvoiceXml('demo', 'inv-1', path))).toContain('XRechnung');
        });
    });
};

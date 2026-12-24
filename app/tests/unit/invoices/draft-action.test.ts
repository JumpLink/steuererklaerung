/** Saving a draft through the command layer, as the invoice dialog does. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getOutgoingInvoice, listOutgoingInvoicesFor } from '../../../src/core/actions/outgoing-invoices.ts';
import { saveContact } from '../../../src/core/actions/contacts.ts';
import { addProject } from '../../../src/core/actions/projects.ts';
import { getRechnungProjekt } from '../../../src/core/actions/rechnung-projekt.ts';
import { listOpenTimeForInvoice } from '../../../src/core/actions/time-invoice.ts';
import { addTimeEntry } from '../../../src/core/actions/time.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import type { OutgoingInvoiceDraft } from '../../../src/core/invoices/provider.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

export default async () => {
    await describe('save_outgoing_invoice_draft', async () => {
        const before = { ...process.env };
        let dirs: string[] = [];
        let contactId = '';

        const save = (over: Record<string, unknown>, title = 'Beratung'): Promise<OutgoingInvoiceDraft> =>
            runAction(
                'save_outgoing_invoice_draft',
                {
                    entityId: 'firma',
                    input: {
                        contactId,
                        issueDate: '2026-05-01',
                        dueDate: '2026-05-15',
                        currency: 'EUR',
                        iban: '',
                        items: [{ title, quantity: '1', unit_price: '100', vat_rate: '19' }],
                    },
                    ...over,
                },
                { origin: 'desktop' },
            ) as Promise<OutgoingInvoiceDraft>;

        beforeEach(async () => {
            const ledger = mkdtempSync(join(tmpdir(), 'steuer-draft-'));
            const { dir, path } = writeManifestFixture({
                entities: [{ id: 'firma', invoicing: { type: 'self' } }],
            });
            dirs = [ledger, dir];
            process.env.LEDGER_DB_PATH = join(ledger, 'ledger.db');
            process.env.STEUER_WORKSPACE = path;
            contactId = saveContact({ entityId: 'firma', name: 'Beispiel GmbH', city: 'Musterstadt' }).id;
        });
        afterEach(async () => {
            process.env.LEDGER_DB_PATH = before.LEDGER_DB_PATH;
            if (before.STEUER_WORKSPACE === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = before.STEUER_WORKSPACE;
            for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
        });

        await it('changes the draft it names instead of adding a second one', async () => {
            const { id } = await save({});
            expect((await save({ id }, 'Schulung')).id).toBe(id);
            expect((await listOutgoingInvoicesFor('firma')).length).toBe(1);
            expect((await getOutgoingInvoice('firma', id))?.items?.[0].title).toBe('Schulung');
        });

        await it('keeps the project and reserves the hours', async () => {
            const project = addProject('firma', { name: 'Relaunch', contactId });
            const entry = addTimeEntry({
                entityId: 'firma',
                project: project.name,
                projectId: project.id,
                contactId,
                startedAt: '2026-04-02T08:00:00.000Z',
                endedAt: '2026-04-02T09:00:00.000Z',
            });
            const { id } = await save({ projectId: project.id, timeEntryIds: [entry.id] });
            expect(getRechnungProjekt('firma', id)).toBe(project.id);
            expect(listOpenTimeForInvoice('firma', { projectId: project.id }).length).toBe(0);
            await save({ id, projectId: null });
            expect(getRechnungProjekt('firma', id)).toBe(null);
        });

        await it('refuses a field the action does not have', async () => {
            let message = '';
            await save({ links: { projectId: null } }).catch((err: Error) => (message = err.message));
            expect(message).toContain('links');
            expect((await listOutgoingInvoicesFor('firma')).length).toBe(0);
        });
    });
};

/** The time-entry actions: what a person or an agent may hand in, and what a billed entry refuses. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { saveContact } from '../../../src/core/actions/contacts.ts';
import { addProject } from '../../../src/core/actions/projects.ts';
import type { TimeEntry } from '@steuererklaerung/store';
import { billTimeEntries, instantOf, listTime } from '../../../src/core/actions/time.ts';
import { runAction } from '../../../src/core/commands/catalog/run.ts';
import { writeManifestFixture } from '../../helpers/manifest-fixture.ts';

const FIRMA = { id: 'firma', name: 'Firma', kind: 'einzelunternehmen' as const };

export default async () => {
    await describe('time entry actions', async () => {
        let dir = '';
        let manifestDir = '';
        let contactId = '';
        const run = <T>(name: string, input: Record<string, unknown>) =>
            runAction(name, input, { origin: 'cli' }) as Promise<T>;
        const add = (over: Record<string, unknown> = {}) =>
            run<TimeEntry>('add_time_entry', {
                entityId: 'firma',
                project: 'Wartung',
                contactId,
                startedAt: '2026-04-02T08:00:00Z',
                endedAt: '2026-04-02T10:00:00Z',
                ...over,
            });

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'time-rules-'));
            const manifest = writeManifestFixture({ entities: [FIRMA] });
            manifestDir = manifest.dir;
            vi.stubEnv('STEUER_WORKSPACE', manifest.path);
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            contactId = saveContact({ entityId: 'firma', name: 'Beispiel GmbH' }).id;
        });
        afterEach(() => {
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
            rmSync(manifestDir, { recursive: true, force: true });
        });

        await it('reads a local time and stores the instant, and refuses a day without a time', async () => {
            expect(instantOf('2026-08-12 14:00')).toBe(new Date(2026, 7, 12, 14, 0).toISOString());
            expect(instantOf('2026-08-12T14:00:00+02:00')).toBe('2026-08-12T12:00:00.000Z');
            for (const text of ['2026-08-12', 'gestern', '']) expect(() => instantOf(text)).toThrow();
        });

        await it('links the project the label names and takes its customer', async () => {
            const project = addProject('firma', { name: 'Relaunch', contactId });
            const entry = await add({ project: 'relaunch', contactId: undefined });
            expect([entry.project, entry.projectId, entry.contactId]).toStrictEqual([
                'Relaunch',
                project.id,
                contactId,
            ]);
            const free = await add({ project: 'relaunch', projectId: null });
            expect(free.projectId).toBe(null);
        });

        await it('refuses an end before the start, when adding and when stopping', async () => {
            await expect(add({ endedAt: '2026-04-02T07:00:00Z' })).rejects.toThrow();
            await run('start_tracking', { entityId: 'firma', project: 'Wartung', startedAt: '2026-04-02T08:00:00Z' });
            await expect(
                run('stop_tracking', { entityId: 'firma', endedAt: '2026-04-02T07:00:00Z' }),
            ).rejects.toThrow();
            expect(listTime({ entityId: 'firma', running: true }).length).toBe(1);
        });

        await it('changes only the named fields: a note does not restart the clock', async () => {
            const entry = await add();
            const noted = await run<TimeEntry>('update_time_entry', { id: entry.id, note: 'Telefonat' });
            expect(noted).toStrictEqual({ ...entry, note: 'Telefonat', updatedAt: noted.updatedAt });
            const longer = await run<TimeEntry>('update_time_entry', { id: entry.id, endedAt: '2026-04-02T11:00:00Z' });
            expect(longer.durationSeconds).toBe(3 * 3600);
            expect(longer.note).toBe('Telefonat');
        });

        await it('moves the link along when the project name changes', async () => {
            addProject('firma', { name: 'Relaunch', contactId });
            const { id, projectId } = await add({ project: 'Relaunch' });
            expect(projectId).not.toBeNull();
            const free = await run<TimeEntry>('update_time_entry', { id, project: 'Wartung' });
            expect([free.project, free.projectId, free.contactId]).toStrictEqual(['Wartung', null, contactId]);
        });

        await it('keeps an entry that is on an invoice', async () => {
            const { id } = await add();
            billTimeEntries([id], 'si_1');
            await expect(run('remove_time_entry', { id })).rejects.toThrow(/si_1/);
            await expect(run('update_time_entry', { id, durationSeconds: 60 })).rejects.toThrow(/si_1/);
            await expect(run('remove_time_entry', { id: 't_unknown' })).rejects.toThrow(/t_unknown/);
            expect(listTime({ entityId: 'firma' })[0].durationSeconds).toBe(2 * 3600);
        });

        await it('refuses a new entry under an id that is taken, which would overwrite a billed one', async () => {
            const { id } = await add();
            billTimeEntries([id], 'si_1');
            await expect(add({ id, note: 'neu' })).rejects.toThrow(id);
            await expect(run('start_tracking', { entityId: 'firma', project: 'Wartung', id })).rejects.toThrow(id);
            expect(listTime({ entityId: 'firma' }).map((e) => [e.note, e.invoiceId])).toStrictEqual([[null, 'si_1']]);
        });

        await it('keeps an entry that a draft reserves', async () => {
            const { id } = await add();
            const { invoice } = await run<{ invoice: { id: string } }>('create_invoice_from_time', {
                entityId: 'firma',
                contactId,
                hourlyRate: 85,
                vatRate: 0.19,
            });
            await expect(run('remove_time_entry', { id })).rejects.toThrow(invoice.id);
            await expect(run('update_time_entry', { id, durationSeconds: 60 })).rejects.toThrow(invoice.id);
        });

        await it('clears a field that is set to null', async () => {
            const { id } = await add({ note: 'Telefonat' });
            expect((await run<TimeEntry>('update_time_entry', { id, note: null })).note).toBeNull();
        });

        await it('bills in EUR with the VAT rate as a fraction, and refuses a percent', async () => {
            await add();
            const bill = { entityId: 'firma', contactId, hourlyRate: 85 };
            await expect(run('create_invoice_from_time', { ...bill, vatRate: 19 })).rejects.toThrow(/vatRate/);
            await expect(run('create_invoice_from_time', { ...bill, hourlyRate: 0, vatRate: 0.19 })).rejects.toThrow();
            const { invoice } = await run<{ invoice: { totals: { net: number; gross: number } } }>(
                'create_invoice_from_time',
                { ...bill, vatRate: 0.19 },
            );
            expect([invoice.totals.net, invoice.totals.gross]).toStrictEqual([170, 202.3]);
        });
    });
};

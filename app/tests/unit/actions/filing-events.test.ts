/** Letters, notices and notes of a filing, and the objection deadline estimated from a notice. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { documentUse, ledgerDbPath, migrate, openLedger } from '@steuererklaerung/store';

import {
    listFilingEvents,
    nextYearHinweise,
    recordFilingEvent,
    removeFilingEvent,
    updateFilingEvent,
} from '../../../src/core/actions/filing-events.ts';
import {
    attachFilingDocument,
    listFilingDocuments,
    listFilings,
    recordFiling,
    removeFiling,
} from '../../../src/core/actions/filings.ts';
import { buildFristenReminder, buildTaxIcsEvents, reminderItem } from '../../../src/core/actions/fristen-reminder.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { einspruchsfrist } from '../../../src/core/elster/einspruchsfrist.ts';
import { vorAbgabeHinweise } from '../../../src/core/elster/vor-abgabe.ts';

const EST = { entityId: 'privat', kind: 'est', period: '2025' } as const;

export default async () => {
    await describe('einspruchsfrist', async () => {
        await it('is one month after the fourth day', async () => {
            // Wed 04.03.2026 → received Sun 08.03., so Mon 09.03. → Thu 09.04.
            expect(einspruchsfrist('2026-03-04')).toBe('2026-04-09');
            // Thu 05.03. → received Mon 09.03. → Thu 09.04.
            expect(einspruchsfrist('2026-03-05')).toBe('2026-04-09');
        });

        await it('moves an end on a weekend to Monday', async () => {
            // Tue 01.09.2026 → received Sat 05.09., so Mon 07.09. → Wed 07.10.
            expect(einspruchsfrist('2026-09-01')).toBe('2026-10-07');
            // Mon 06.07.2026 → received Fri 10.07. → Mon 10.08.
            expect(einspruchsfrist('2026-07-06')).toBe('2026-08-10');
            // Mon 04.05.2026 → received Fri 08.05. → Mon 08.06.; Tue 05.05. → Sat → Mon 11.05. → Thu 11.06.
            expect(einspruchsfrist('2026-05-04')).toBe('2026-06-08');
            // Mon 13.04.2026 → received Fri 17.04. → Sun 17.05., so Mon 18.05.
            expect(einspruchsfrist('2026-04-13')).toBe('2026-05-18');
        });

        await it('ends on the last day of a shorter month', async () => {
            // Tue 27.01.2026 → received Sat 31.01., so Mon 02.02. → Mon 02.03.
            expect(einspruchsfrist('2026-01-27')).toBe('2026-03-02');
            // Mon 25.08.2025 → received Fri 29.08. → Mon 29.09.
            expect(einspruchsfrist('2025-08-25')).toBe('2025-09-29');
            // Wed 27.05.2026 → received Sun 31.05., so Mon 01.06. → Wed 01.07.
            expect(einspruchsfrist('2026-05-27')).toBe('2026-07-01');
            // Fri 27.03.2026 → received Tue 31.03. → Thu 30.04.
            expect(einspruchsfrist('2026-03-27')).toBe('2026-04-30');
        });

        await it('refuses a notice from before 2025, when it was three days', async () => {
            expect(() => einspruchsfrist('2024-12-31')).toThrow('before 2025');
        });
    });

    await describe('filing events', async () => {
        let dir = '';
        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-filing-events-'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', dir);
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            recordFiling({ ...EST, filedAt: '2026-02-01', declaredAmount: 100 });
        });
        afterEach(async () => {
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        const open = (today: string) => listFilingEvents({ open: true, today });

        await it('keeps a letter open until it is dealt with', async () => {
            const { id } = recordFilingEvent({ ...EST, type: 'query', date: '2026-03-02', dueDate: '2026-03-20' });
            const [item] = open('2026-03-18');
            expect([item.filing, item.daysUntil, item.overdue]).toStrictEqual([
                'Einkommensteuererklärung 2025',
                2,
                false,
            ]);
            expect(open('2026-03-21')[0].overdue).toBe(true);

            updateFilingEvent(id, { dueDate: '2026-04-10' });
            expect(open('2026-03-21')[0].daysUntil).toBe(20);

            updateFilingEvent(id, { closedAt: '2026-04-01' });
            expect(open('2026-03-21').length).toBe(0);
            const [closed] = listFilingEvents({ today: '2026-05-01' });
            expect([closed.dueDate, closed.daysUntil, closed.overdue]).toStrictEqual(['2026-04-10', null, false]);

            updateFilingEvent(id, { closedAt: null });
            expect(open('2026-03-21').length).toBe(1);
        });

        await it('starts the objection deadline of a notice and records what was assessed', async () => {
            const event = recordFilingEvent({
                ...EST,
                type: 'notice',
                date: '2026-03-05',
                documentRef: 'paperless:7',
                assessedAmount: -210.2,
            });
            expect(event.dueDate).toBe('2026-04-09');
            const [filing] = listFilings();
            expect([filing.assessedAmount, filing.assessedAt, filing.declaredAmount, filing.filedAt]).toStrictEqual([
                -210.2,
                '2026-03-05',
                100,
                '2026-02-01',
            ]);
            expect(listFilingDocuments().map((d) => [d.documentRef, d.role])).toStrictEqual([
                ['paperless:7', 'bescheid'],
            ]);
            const db = openLedger(ledgerDbPath());
            migrate(db);
            db.exec('DELETE FROM filing_documents');
            expect(documentUse(db, 'paperless', '7', EST.entityId)).toBe('filing');
            db.close();
        });

        await it('prefers the deadline the person entered', async () => {
            const event = recordFilingEvent({ ...EST, type: 'notice', date: '2024-05-02', dueDate: '2024-06-05' });
            expect(event.dueDate).toBe('2024-06-05');
        });

        await it('keeps the role of a letter that is attached already', async () => {
            attachFilingDocument({ ...EST, documentRef: 'paperless:8', role: 'mahnung' });
            recordFilingEvent({ ...EST, type: 'query', date: '2026-03-02', documentRef: 'paperless:8' });
            expect(listFilingDocuments().map((d) => d.role)).toStrictEqual(['mahnung']);
        });

        await it('refuses what makes no sense and writes nothing then', async () => {
            const query = { ...EST, type: 'query', date: '2026-03-02' } as const;
            expect(() => recordFilingEvent({ ...query, period: '2024' })).toThrow('Record the filing first');
            expect(() => recordFilingEvent({ ...query, assessedAmount: 5 })).toThrow('Only a notice');
            expect(() => recordFilingEvent({ ...query, date: '2026-02-30' })).toThrow('is not a date');
            expect(() => recordFilingEvent({ ...query, type: 'next-year', note: ' ' })).toThrow('next return');
            expect(() => updateFilingEvent('fe_x', { closedAt: '2026-03-02' })).toThrow('no filing event');
            expect(listFilingEvents().length).toBe(0);
            expect(listFilings()[0].assessedAmount).toBeNull();
        });

        await it('keeps the filing while something is recorded for it', async () => {
            const { id } = recordFilingEvent({ ...EST, type: 'query', date: '2026-03-02' });
            expect(() => removeFiling('privat', 'est', '2025')).toThrow('Remove them first');
            expect(removeFilingEvent(id)).toBe(true);
            expect(removeFilingEvent(id)).toBe(false);
            expect(removeFiling('privat', 'est', '2025')).toBe(true);
        });

        await it('shows a note when the next return is prepared, until it is taken over', async () => {
            const { id } = recordFilingEvent({ ...EST, type: 'next-year', date: '2026-03-02', note: 'Attach X' });
            expect(nextYearHinweise('privat', 2025).length).toBe(0);
            expect(nextYearHinweise('gbr', 2026).length).toBe(0);
            const hints = vorAbgabeHinweise(nextYearHinweise('privat', 2026));
            expect(hints.map((h) => [h.title, h.text])).toStrictEqual([
                ['Noted for this return: Einkommensteuererklärung 2025', 'Attach X'],
            ]);
            updateFilingEvent(id, { closedAt: '2027-02-01' });
            expect(nextYearHinweise('privat', 2026).length).toBe(0);
        });

        await it('puts open letters into the calendar and the reminder', async () => {
            recordFilingEvent({ ...EST, type: 'query', date: '2026-03-02', dueDate: '2026-03-20' });
            recordFilingEvent({ ...EST, type: 'next-year', date: '2026-03-02', note: 'Attach X' });
            const items = open('2026-03-18');
            const events = buildTaxIcsEvents([], [], items);
            expect(events.map((e) => [e.date, e.summary, e.alarmDaysBefore])).toStrictEqual([
                [
                    '2026-03-20',
                    `[Tax] ${items[0].entityName}: Letter from the tax office — Einkommensteuererklärung 2025`,
                    7,
                ],
            ]);
            const reminder = buildFristenReminder(items.map(reminderItem));
            expect(reminder?.dueSoon).toBe(1);
            expect(reminder?.body).toContain('Letter from the tax office — ');
        });

        await it('lets an agent record and close, and offers it only with a tax module', async () => {
            for (const name of ['record_filing_event', 'update_filing_event', 'remove_filing_event']) {
                expect([name, CATALOG[name].effects, CATALOG[name].approval === true]).toStrictEqual([
                    name,
                    'local',
                    false,
                ]);
            }
            expect(CATALOG['record_filing_event'].requiresCapability).toBe('taxFiling');
            expect(CATALOG['list_filing_events'].effects).toBe('read');
        });
    });
};

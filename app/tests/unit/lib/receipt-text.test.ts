import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from '@gjsify/unit';
import { BuiltinDmsProvider } from '@steuererklaerung/dms';
import { ledgerDbPath, migrate, openLedger } from '@steuererklaerung/store';

import { suggestReceiptDetails } from '../../../src/core/actions/receipt-text.ts';
import { buildHybridPdf } from '../../../src/core/lib/demo/hybrid-pdf.ts';
import { seedEntities } from '../../../src/core/lib/ledger/seed.ts';
import { suggestFromText } from '../../../src/core/lib/receipt-text.ts';

const TODAY = '2026-12-30';
const gross = (...lines: string[]): number | null => suggestFromText(lines.join('\n'), TODAY).gross?.value ?? null;
const date = (...lines: string[]): string | null => suggestFromText(lines.join('\n'), TODAY).date?.value ?? null;

export default async () => {
    await describe('The amount in the text of a receipt', async () => {
        await it('is the total of an invoice, not its net sum or its tax', async () => {
            const lines = ['Zwischensumme 1.000,00 €', 'Summe netto 1.000,00', 'zzgl. 19 % USt 190,00 €'];
            expect(gross(...lines, 'Gesamtbetrag 1.190,00 €')).toBe(1190);
            expect(gross('Summe 1.000,00 €', 'USt. 19 % 190,00 €', 'Rechnungsbetrag: 1 190,00 EUR')).toBe(1190);
            expect(gross('Gesamtbetrag inkl. 19 % MwSt. 119,00 €')).toBe(119);
        });

        await it('is the sum of a till receipt, not what was given or came back', async () => {
            expect(gross('Brot 3,20 A', 'SUMME EUR 12,34', 'Gegeben EUR 20,00', 'Rückgeld EUR 7,66')).toBe(12.34);
            expect(gross('Total 12.34 €')).toBe(12.34);
        });

        await it('may stand alone in the line below its name', async () => {
            const { gross: found } = suggestFromText('Zu zahlen\n119,00 €\nDanke', TODAY);
            expect(found).toStrictEqual({ value: 119, line: 'Zu zahlen 119,00 €' });
            expect(gross('Gesamtbetrag', 'Porto und Versand 4,90 €')).toBe(null);
        });

        await it('is not suggested when the text is not clear', async () => {
            expect(gross('Rechnungsbetrag 119,00 €', 'Zu zahlen 69,00 €')).toBe(null);
            expect(gross('Gesamt netto 100,00 €', 'USt 19,00 €')).toBe(null);
            expect(gross('Gesamtbetrag fällig am 14.12.2026')).toBe(null);
            expect(gross('Rechnungsbetrag zahlbar bis 14.12')).toBe(null);
            expect(gross('Summe der Steuersätze 19,00 %')).toBe(null);
            expect(gross('')).toBe(null);
        });

        await it('counts once when it is printed on every page', async () => {
            expect(gross('Gesamtbetrag 119,00 €', 'Seite 2', 'Gesamtbetrag 119,00 €')).toBe(119);
        });
    });

    await describe('The date in the text of a receipt', async () => {
        await it('is the one called so, whatever else is dated', async () => {
            expect(date('Lieferdatum 01.12.2026', 'Rechnungsdatum: 14.12.2026', 'Zahlbar bis 28.12.2026')).toBe(
                '2026-12-14',
            );
            expect(date('Datum', '3. Dezember 2026', 'Bestellt am 01.11.2026')).toBe('2026-12-03');
        });

        await it('is the only one there is', async () => {
            expect(date('Markt am Platz', '14.12.26 17:03 Kasse 2')).toBe('2026-12-14');
            expect(date('Paid on 2026-12-14')).toBe('2026-12-14');
        });

        await it('is not suggested when it is unclear, impossible or still to come', async () => {
            expect(date('01.12.2026', '14.12.2026')).toBe(null);
            expect(date('Datum: 31.02.2026')).toBe(null);
            expect(date('Rechnungsdatum 14.12.2027')).toBe(null);
            expect(date('Zahlbar bis 14.12.2026')).toBe(null);
            expect(date('Version 1.14.12.2026')).toBe(null);
        });
    });

    await describe('The suggestion for a stored receipt', async () => {
        await it('comes from the text of the scanner, else from the PDF', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'steuer-vorschlag-'));
            vi.stubEnv('TRANSACTIONS_DATA_DIR', dir);
            vi.stubEnv('LEDGER_DB_PATH', join(dir, 'ledger.db'));
            try {
                const db = openLedger(ledgerDbPath());
                migrate(db);
                seedEntities(db);
                db.close();
                const provider = new BuiltinDmsProvider('gbr');
                const bytes = buildHybridPdf({ text: 'Gesamtbetrag 119,00 EUR' });
                const doc = await provider.store({ bytes, filename: 'a.pdf', mimeType: 'application/pdf' });
                expect((await suggestReceiptDetails(provider, doc.id)).gross?.value).toBe(119);
                await provider.setMetadata(doc.id, { ocrText: 'Gesamtbetrag 12,50 EUR', ocrSource: 'scan' });
                expect((await suggestReceiptDetails(provider, doc.id)).gross?.value).toBe(12.5);
                expect(await suggestReceiptDetails(provider, 'gibt-es-nicht')).toStrictEqual({ gross: null, date: null });
            } finally {
                vi.unstubAllEnvs();
                rmSync(dir, { recursive: true, force: true });
            }
        });
    });
};

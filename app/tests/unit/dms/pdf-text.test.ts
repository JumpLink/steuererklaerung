import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from '@gjsify/unit';
import { extractPdfText, layOutText } from '@steuererklaerung/dms';

import { importProtokolle } from '../../../src/core/actions/filing-import.ts';
import {
    declaredAmountOf,
    parseUebertragungsprotokoll,
    type Uebertragungsprotokoll,
} from '../../../src/core/elster/uebertragungsprotokoll.ts';
import { buildHybridPdf, type PlacedPdfText } from '../../../src/core/lib/demo/hybrid-pdf.ts';

const HEAD: PlacedPdfText[] = [
    { x: 50, y: 800, size: 8, text: 'Datenübermittler: Beispiel GbR' },
    { x: 330, y: 800, size: 8, text: 'Eingang auf Server: 15.07.2026, 12:47:31' },
    { x: 50, y: 788, size: 8, text: 'Steuernummer: 12/345/67890' },
    { x: 330, y: 788, size: 8, text: 'Transferticket: ep0000abcdefghijklmnopqrstuvwxyz' },
];

/** A row as the forms print it: the number of the line is smaller and stands a little higher. */
const row = (y: number, zeile: number, label: string, ...values: string[]): PlacedPdfText[] => [
    { x: 40, y: y + 2.8, size: 6, text: String(zeile) },
    { x: 60, y, size: 9, text: label },
    ...values.map((text, i) => ({ x: 480 - 100 * (values.length - 1 - i), y: y - 1, size: 10, text })),
];

const read = async (placed: PlacedPdfText[]): Promise<Uebertragungsprotokoll> =>
    parseUebertragungsprotokoll((await extractPdfText(buildHybridPdf({ placed }))) ?? '');

const messageOf = (attempt: Promise<unknown>): Promise<string> =>
    attempt.then(
        () => '',
        (err: Error) => err.message,
    );

export default async () => {
    await describe('Text of a PDF', async () => {
        await it('keeps lines from top to bottom and columns apart, in whatever order the file draws them', async () => {
            const text = await extractPdfText(
                buildHybridPdf({
                    placed: [
                        { x: 400, y: 600, text: '1.234,56 €' },
                        { x: 50, y: 500, text: 'Fußzeile (Seite 1)' },
                        { x: 50, y: 600, text: 'Summe' },
                    ],
                }),
            );
            const lines = (text ?? '').split('\n').map((line) => line.trim());
            expect(lines.length).toBe(2);
            expect(/^Summe {2,}1\.234,56 €$/.test(lines[0])).toBe(true);
            expect(lines[1]).toBe('Fußzeile (Seite 1)');
        });

        await it('does not pad without limit when the letters have almost no width', async () => {
            const thin = [0, 300, 600].map((x) => ({ str: 'dünn', width: 1e-9, transform: [9, 0, 0, 9, x, 600] }));
            const text = layOutText(thin);
            expect(text.split(/\s+/).join(' ')).toBe('dünn dünn dünn');
            expect(text.length < 1000).toBe(true);
        });

        await it('leaves the bytes with their owner, and says null for what is no PDF', async () => {
            const pdf = buildHybridPdf({ text: 'Rechnung' });
            const size = pdf.byteLength;
            expect(await extractPdfText(pdf)).toBe('Rechnung');
            expect(pdf.byteLength).toBe(size);
            expect(await extractPdfText(new Uint8Array([1, 2, 3]))).toBe(null);
        });
    });

    await describe('An ELSTER protocol from its PDF', async () => {
        await it('reads the annual VAT return: the final payment, not the tax of the whole year', async () => {
            const protokoll = await read([
                ...HEAD,
                { x: 60, y: 740, size: 14, text: 'Umsatzsteuererklärung 2025' },
                ...row(700, 22, 'Lieferungen und sonstige Leistungen zu 19 %', '12.400', '2.356,00'),
                ...row(688.4, 118, 'Verbleibende Umsatzsteuer', '1.800,00'),
                ...row(676.8, 120, 'Noch an die Finanzkasse zu entrichten – Abschlusszahlung', '-1.200,00'),
            ]);
            expect(protokoll.period).toBe('2025');
            expect(protokoll.steuernummer).toBe('12/345/67890');
            expect(protokoll.transferticket).toBe('ep0000abcdefghijklmnopqrstuvwxyz');
            expect(JSON.stringify(protokoll.zeilen.map(({ zeile, values }) => [zeile, values]))).toBe(
                JSON.stringify([
                    [22, [12400, 2356]],
                    [118, [1800]],
                    [120, [-1200]],
                ]),
            );
            expect(declaredAmountOf(protokoll)).toBe(-1200);
        });

        await it('reads the advance VAT return by its Kennzahlen', async () => {
            const kz = (y: number, label: string, number: string, amount: string): PlacedPdfText[] => [
                { x: 50, y, size: 9, text: label },
                { x: 400, y, size: 9, text: number },
                { x: 460, y, size: 9, text: `${amount} €` },
            ];
            const protokoll = await read([
                ...HEAD,
                { x: 50, y: 750, size: 14, text: 'Umsatzsteuer-Voranmeldung' },
                { x: 50, y: 730, size: 9, text: 'Jahr' },
                { x: 150, y: 730, size: 9, text: '2025' },
                { x: 50, y: 718, size: 9, text: 'Zeitraum' },
                { x: 150, y: 718, size: 9, text: 'IV. Kalendervierteljahr' },
                ...kz(690, 'zum Steuersatz von 19 Prozent', '81', '3.100'),
                ...kz(678, 'Verbleibende Umsatzsteuer-Vorauszahlung', '83', '507,80'),
            ]);
            expect(protokoll.period).toBe('2025-Q4');
            expect(declaredAmountOf(protokoll)).toBe(507.8);
        });

        await it('names the file that is no PDF', async () => {
            const file = join(mkdtempSync(join(tmpdir(), 'steuer-protokoll-')), 'kein.pdf');
            writeFileSync(file, 'nur Text');
            const message = await messageOf(importProtokolle([file], { dryRun: true }));
            expect(message.startsWith(`${file}: `)).toBe(true);
        });
    });
};

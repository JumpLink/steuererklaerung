import { contentWidth, LAYOUT, PAGE_HEIGHT, PAGE_WIDTH } from './layout.ts';
import { newSheet } from './sheet-cairo.ts';
import { INK, type Sheet, type TextStyle } from './sheet.ts';
import type { UmsatzPdfModel } from './umsatz-model.ts';

const LEFT = LAYOUT.marginLeft;
const RIGHT = LEFT + contentWidth();
const BOTTOM = PAGE_HEIGHT - LAYOUT.marginBottom - 20;
const ROW_HEIGHT = 15;

const REF = LEFT + 70;
const PARTY = LEFT + 160;
const AMOUNT_WIDTH = 95;
/** The right edges of the three amounts. */
const [NET, VAT, GROSS] = [RIGHT - 200, RIGHT - 100, RIGHT];
const PARTY_WIDTH = NET - PARTY - 90;

function amounts(sheet: Sheet, y: number, values: [net: string, vat: string, gross?: string], style: TextStyle): void {
    const edges = [NET, VAT, GROSS];
    values.forEach((value, i) => {
        if (value != null) sheet.text(edges[i] - AMOUNT_WIDTH, y, value, { ...style, width: AMOUNT_WIDTH, align: 'right' });
    });
}

/**
 * The listing of the revenue of a year on A4, as a formal proof: key data, a warning where a period is
 * missing, a table over as many pages as it takes, and the sums by VAT rate.
 */
export async function renderUmsatzPdf(model: UmsatzPdfModel): Promise<Uint8Array> {
    const sheet = newSheet(PAGE_WIDTH, PAGE_HEIGHT);
    let y = drawTableHeader(sheet, drawHead(sheet, model));
    for (const row of model.rows) {
        if (y + ROW_HEIGHT > BOTTOM) {
            sheet.endPage();
            y = drawTableHeader(sheet, LAYOUT.marginTop);
        }
        sheet.text(LEFT, y, row.date, { size: 8 });
        sheet.text(REF, y, row.ref, { size: 8, width: PARTY - REF - 4 });
        sheet.text(PARTY, y, row.party, { size: 8, width: PARTY_WIDTH });
        amounts(sheet, y, [row.net, row.vat, row.gross], { size: 8 });
        y += ROW_HEIGHT;
    }
    if (y + 24 + model.summary.length * 15 + 40 > BOTTOM) {
        sheet.endPage();
        y = LAYOUT.marginTop;
    }
    drawSummary(sheet, model, y);
    sheet.endPage();
    return sheet.finish();
}

/** Returns where the table may start. */
function drawHead(sheet: Sheet, model: UmsatzPdfModel): number {
    let y: number = LAYOUT.marginTop;
    y += sheet.text(LEFT, y, model.title, { size: 15, bold: true }) + 4;
    y += sheet.text(LEFT, y, model.subtitle, { color: INK.grey }) + 10;
    for (const { label, value } of model.meta) {
        sheet.text(LEFT, y, label, { size: 8, color: INK.grey, width: 150 });
        sheet.text(LEFT + 155, y, value, { bold: true, width: contentWidth() - 155 });
        y += 15;
    }
    if (model.warning) {
        y += 6;
        y += sheet.text(LEFT, y, model.warning, { size: 8.5, bold: true, color: INK.grey, width: contentWidth() }) + 6;
    }
    return y + 6;
}

function drawTableHeader(sheet: Sheet, y: number): number {
    const style = { size: 8, bold: true, color: INK.grey };
    sheet.text(LEFT, y, 'Datum', style);
    sheet.text(REF, y, 'Beleg', style);
    sheet.text(PARTY, y, 'Gegenpartei', { ...style, width: PARTY_WIDTH });
    amounts(sheet, y, ['Netto', 'USt', 'Brutto'], style);
    sheet.line(LEFT, RIGHT, y + 13);
    return y + 17;
}

function drawSummary(sheet: Sheet, model: UmsatzPdfModel, top: number): void {
    let y = top;
    sheet.line(LEFT, RIGHT, y);
    y += 8;
    sheet.text(LEFT, y, 'Zusammenfassung (Netto nach Steuersatz)', { bold: true });
    y += 16;
    for (const rate of model.summary) {
        sheet.text(LEFT, y, rate.label, { width: 200 });
        amounts(sheet, y, [rate.net, rate.vat], {});
        y += 15;
    }
    sheet.line(NET - AMOUNT_WIDTH, GROSS, y + 2);
    y += 8;
    sheet.text(LEFT, y, 'Summe', { size: 11, bold: true, width: 200 });
    amounts(sheet, y, [model.totalNet, model.totalVat, model.totalGross], { size: 11, bold: true });
    y += 24;
    if (model.note) sheet.text(LEFT, y, model.note, { size: 8, color: INK.grey, width: contentWidth() });
}

import { contentWidth, itemColumns, LAYOUT, PAGE_HEIGHT, PAGE_WIDTH, paginateItems } from './layout.ts';
import type { InvoicePdfModel, PdfItemRow } from './model.ts';
import { qrMatrix, type QrMatrix } from './qr.ts';
import { newSheet } from './sheet-cairo.ts';
import { INK, type Sheet } from './sheet.ts';

const LEFT = LAYOUT.marginLeft;
/** Between the top margin and the info block below. */
const LOGO = { x: PAGE_WIDTH - LAYOUT.marginRight - 120, y: LAYOUT.marginTop, width: 120, height: 60 };
const ROW_PADDING = 6;

const titleOf = (row: PdfItemRow): string => (row.description ? `${row.title}\n${row.description}` : row.title);

/** The invoice on A4 after DIN 5008. Async, as the QR encoder loads only when one is needed. */
export async function renderInvoicePdf(model: InvoicePdfModel): Promise<Uint8Array> {
    const sheet = newSheet(PAGE_WIDTH, PAGE_HEIGHT);
    const qr = model.qrPayload ? await qrMatrix(model.qrPayload) : null;

    const firstBodyTop = LAYOUT.addressTop + LAYOUT.addressHeight + 30 + (model.intro ? 40 : 10) + 22;
    const contBodyTop = LAYOUT.marginTop + 22;
    const pages = paginateItems(model.items, {
        firstBodyTop,
        contBodyTop,
        // Generous: what the totals and the note need on the last page.
        totalsHeight: 24 * (model.vatRows.length + 3) + (model.note ? 40 : 0),
        measure: (row, width) => sheet.measure(titleOf(row), { width }).height + ROW_PADDING,
    });

    pages.forEach((page, index) => {
        if (index === 0) drawHead(sheet, model);
        let y = (index === 0 ? firstBodyTop : contBodyTop) - 20;
        drawTableHeader(sheet, model, y);
        y += 18;
        sheet.line(LEFT, LEFT + contentWidth(), y);
        y += 4;
        for (const row of page.rows) y += drawItem(sheet, row, y);
        if (page.isLast) {
            drawTotals(sheet, model, y + 8);
            drawFooter(sheet, model, qr);
        }
        sheet.endPage();
    });
    return sheet.finish();
}

function drawHead(sheet: Sheet, model: InvoicePdfModel): void {
    if (model.logoPath) {
        try {
            sheet.picture(model.logoPath, LOGO);
        } catch (err) {
            // An invoice without its logo is still a valid one.
            console.error(`[pdf] the logo ${model.logoPath} cannot be read: ${String(err)}`);
        }
    }
    const { address, info, title, intro } = model;
    const width = LAYOUT.addressWidth;
    sheet.text(LEFT, LAYOUT.senderTop - 12, address.senderLine, { size: 7, color: INK.grey, width });
    sheet.text(LEFT, LAYOUT.addressTop, address.recipientLines.join('\n'), { size: 11, width });
    let y = LAYOUT.infoTop;
    for (const row of info) {
        sheet.text(LAYOUT.infoLeft, y, row.label, { size: 7, color: INK.grey });
        sheet.text(LAYOUT.infoLeft, y + 10, row.value, { size: 9, bold: true });
        y += 24;
    }
    const titleY = LAYOUT.addressTop + LAYOUT.addressHeight + 6;
    sheet.text(LEFT, titleY, title, { size: 15, bold: true });
    if (intro) sheet.text(LEFT, titleY + 24, intro, { size: 9, width: contentWidth() });
}

function drawTableHeader(sheet: Sheet, { itemColumns: names }: InvoicePdfModel, y: number): void {
    const labels: Record<string, string> = {
        position: names.pos,
        title: names.title,
        quantity: names.quantity,
        unitPrice: names.unitPrice,
        vatRate: names.vat,
        net: names.net,
    };
    for (const { x, key, width, align } of itemColumns()) {
        sheet.text(LEFT + x, y, labels[key] ?? '', { size: 8, bold: true, color: INK.grey, width, align });
    }
}

function drawItem(sheet: Sheet, row: PdfItemRow, y: number): number {
    const cells: Record<string, string> = {
        position: String(row.position),
        title: titleOf(row),
        quantity: row.unit ? `${row.quantity} ${row.unit}` : row.quantity,
        unitPrice: row.unitPrice,
        vatRate: row.vatRate,
        net: row.net,
    };
    let height = 12;
    for (const { x, key, width, align } of itemColumns()) {
        const own = sheet.text(LEFT + x, y, cells[key] ?? '', { width, align });
        if (key === 'title') height = Math.max(height, own);
    }
    return height + ROW_PADDING;
}

function drawTotals(sheet: Sheet, model: InvoicePdfModel, top: number): void {
    const labelX = LEFT + contentWidth() - 200;
    const valueX = LEFT + contentWidth() - 90;
    let y = top;
    const amount = (label: string, value: string, style: { size?: number; bold?: boolean } = {}): void => {
        // Wider than the line above the sum: the name of the sum must stay on its line.
        sheet.text(labelX - 90, y, label, { ...style, width: 200, align: 'right' });
        sheet.text(valueX, y, value, { ...style, width: 90, align: 'right' });
    };
    amount('Nettobetrag', model.totalNet);
    y += 16;
    for (const rate of model.vatRows) {
        amount(rate.label, rate.vat);
        y += 16;
    }
    sheet.line(labelX, valueX + 90, y + 2);
    y += 8;
    amount(`${model.grossLabel} (${model.currency})`, model.totalGross, { size: 11, bold: true });
    y += 24;
    if (model.note) sheet.text(LEFT, y, model.note, { size: 8, color: INK.grey, width: contentWidth() });
}

function drawFooter(sheet: Sheet, { footerColumns }: InvoicePdfModel, qr: QrMatrix | null): void {
    const top = PAGE_HEIGHT - LAYOUT.marginBottom - LAYOUT.footerHeight + 6;
    const right = LEFT + contentWidth();
    sheet.line(LEFT, right, top - 6);

    const forColumns = contentWidth() - (qr ? LAYOUT.qrSize + 12 : 0);
    const columnWidth = forColumns / Math.max(1, footerColumns.length);
    footerColumns.forEach(({ heading, lines }, i) => {
        const [x, width] = [LEFT + i * columnWidth, columnWidth - 6];
        sheet.text(x, top, heading, { size: 7, bold: true, color: INK.grey, width });
        sheet.text(x, top + 10, lines.join('\n'), { size: 7, color: INK.grey, width });
    });
    if (qr) drawGiroCode(sheet, qr, right - LAYOUT.qrSize, top);
}

function drawGiroCode(sheet: Sheet, qr: QrMatrix, x: number, y: number): void {
    const side = LAYOUT.qrSize / qr.size;
    const all = Array.from({ length: qr.size * qr.size }, (_v, i) => [Math.floor(i / qr.size), i % qr.size]);
    const dark = all.filter(([row, column]) => qr.dark(row, column));
    sheet.boxes(dark.map(([row, column]) => ({ x: x + column * side, y: y + row * side, width: side, height: side })));
    const caption = { size: 6, color: INK.grey, width: LAYOUT.qrSize };
    sheet.text(x, y + LAYOUT.qrSize + 2, 'Scan-to-pay (GiroCode)', caption);
}

import { LAYOUT, PAGE_HEIGHT, PAGE_WIDTH, tableColumnLayout } from './layout.ts';
import { newSheet } from './sheet-cairo.ts';
import { INK, type Sheet } from './sheet.ts';
import type { SteuerblattModel, SteuerblattRow, SteuerblattTable } from './steuerblatt-model.ts';

const LEFT = LAYOUT.marginLeft;
const VALUE_WIDTH = 150;
const TABLE_FONT = 8;
const TABLE_GAP = 10;

/**
 * The check sheet of a tax return on A4: headings, labels with their values, tables and warnings, to read
 * before the return is sent.
 */
export async function renderSteuerblattPdf(model: SteuerblattModel): Promise<Uint8Array> {
    const [width, height] = model.landscape ? [PAGE_HEIGHT, PAGE_WIDTH] : [PAGE_WIDTH, PAGE_HEIGHT];
    const writer = new Writer(newSheet(width, height), width, height);
    writer.head(model);
    for (const section of model.sections) {
        writer.heading(section.heading);
        if (section.table) writer.table(section.table);
        for (const row of section.rows) writer.row(row);
        writer.y += 6;
    }
    writer.closing(model);
    return writer.finish();
}

/** Writes from top to bottom and turns the page where it ends. */
class Writer {
    y: number = LAYOUT.marginTop;
    private readonly width: number;
    private readonly right: number;
    private readonly bottom: number;

    constructor(
        private readonly sheet: Sheet,
        pageWidth: number,
        pageHeight: number,
    ) {
        this.width = pageWidth - LAYOUT.marginLeft - LAYOUT.marginRight;
        this.right = LEFT + this.width;
        this.bottom = pageHeight - LAYOUT.marginBottom - 20;
    }

    /** Whether a new page was started, as `needed` was no longer free on this one. */
    private room(needed: number): boolean {
        if (this.y + needed <= this.bottom) return false;
        this.sheet.endPage();
        this.y = LAYOUT.marginTop;
        return true;
    }

    head({ title, subtitle, meta }: SteuerblattModel): void {
        const { sheet, width } = this;
        // With a width, as a long title would run over the right margin.
        this.y += sheet.text(LEFT, this.y, title, { size: 15, bold: true, width }) + 4;
        this.y += sheet.text(LEFT, this.y, subtitle, { color: INK.grey, width }) + 10;
        for (const { label, value } of meta) {
            sheet.text(LEFT, this.y, label, { size: 8, color: INK.grey, width: 150 });
            sheet.text(LEFT + 155, this.y, value, { bold: true, width: width - 155 });
            this.y += 15;
        }
        this.y += 6;
    }

    heading(text: string): void {
        this.room(44);
        this.sheet.line(LEFT, this.right, this.y);
        this.y += 8;
        this.y += this.sheet.text(LEFT, this.y, text, { size: 10, bold: true }) + 6;
    }

    row({ label, value, indent, emphasis: bold }: SteuerblattRow): void {
        this.room(18);
        const inset = indent ? 16 : 0;
        const width = this.width - VALUE_WIDTH - 20 - inset;
        const height = this.sheet.text(LEFT + inset, this.y, label, { bold, width });
        if (value) {
            this.sheet.text(this.right - VALUE_WIDTH, this.y, value, { bold, width: VALUE_WIDTH, align: 'right' });
        }
        this.y += Math.max(height, 14);
    }

    table(table: SteuerblattTable): void {
        const { columns, rows, footer } = table;
        const places = this.columnsOf(table);
        const drawRow = (cells: string[], bold: boolean, color: (typeof INK)['black' | 'grey'] = INK.black): number => {
            const heights = cells.map((cell, i) => {
                const { x, width } = places[i];
                return this.sheet.text(LEFT + x, this.y, cell, {
                    size: TABLE_FONT,
                    bold,
                    width,
                    align: columns[i].align,
                    color,
                });
            });
            return Math.max(12, ...heights);
        };
        const drawHead = (): void => {
            this.y += drawRow(
                columns.map((column) => column.header),
                true,
                INK.grey,
            );
            this.sheet.line(LEFT, this.right, this.y + 1);
            this.y += 5;
        };
        drawHead();
        for (const row of rows) {
            if (this.room(28)) drawHead();
            this.y += drawRow(row, false) + 2;
        }
        if (footer) {
            this.sheet.line(LEFT, this.right, this.y);
            this.y += 4;
            this.y += drawRow(footer, true) + 2;
        }
        this.y += 4;
    }

    /** A column that does not wrap is as wide as its widest cell. */
    private columnsOf({ columns, rows, footer }: SteuerblattTable): { x: number; width: number }[] {
        const widthOf = (text: string, bold: boolean): number =>
            this.sheet.measure(text, { size: TABLE_FONT, bold }).width;
        const natural = columns.map(({ nowrap, header }, i) => {
            if (!nowrap) return null;
            const cells = rows.map((row) => widthOf(row[i] ?? '', false));
            return Math.ceil(Math.max(widthOf(header, true), widthOf(footer?.[i] ?? '', true), ...cells)) + 1;
        });
        const weights = columns.map((column) => column.weight ?? 1);
        return tableColumnLayout(natural, weights, this.width, TABLE_GAP);
    }

    closing({ warnings, note }: SteuerblattModel): void {
        const { sheet, width } = this;
        if (warnings.length > 0) {
            this.room(20 + warnings.length * 14);
            this.y += 4;
            for (const warning of warnings) {
                const style = { size: 8.5, bold: true, color: INK.grey, width };
                this.y += sheet.text(LEFT, this.y, `⚠ ${warning}`, style) + 4;
            }
        }
        if (note) {
            this.room(30);
            this.y += 6;
            sheet.text(LEFT, this.y, note, { size: 8, color: INK.grey, width });
        }
    }

    finish(): Uint8Array {
        this.sheet.endPage();
        return this.sheet.finish();
    }
}

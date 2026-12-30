/** <BhBwaMatrix> — the BWA month by month: one wide table, or on a phone the months beside names that stay. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import Pango from '@girs/pango-1.0';

import { eur, pct } from '../../../core/lib/format.ts';
import type { BwaLine, BwaResult } from '../../../core/elster/bwa.ts';
import { _ } from '../i18n.ts';
import '../widgets/filter-chips.ts';
import type { BhFilterChips } from '../widgets/filter-chips.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { bwaDefaultMonth, bwaMonthScrollTarget } from '../widgets/phone-rules.ts';
import { whenSized } from '../widgets/when-sized.ts';
import Template from './bwa-matrix.blp?template';
import { MONTHS } from './util.ts';

const monthName = (month: number): string => MONTHS[month] ?? String(month);

const emphasised = ({ level }: BwaLine): boolean => level === 'subtotal' || level === 'result';

function headerCell(text: string, numeric: boolean): Gtk.Label {
    return new Gtk.Label({
        label: text,
        xalign: numeric ? 1 : 0,
        halign: numeric ? Gtk.Align.END : Gtk.Align.START,
        cssClasses: ['heading', 'caption'],
    });
}

function nameCell(line: BwaLine, phone: boolean): Gtk.Label {
    return new Gtk.Label({
        label: line.label,
        xalign: 0,
        halign: Gtk.Align.START,
        marginStart: line.level === 'line' ? 12 : 0,
        cssClasses: emphasised(line) ? ['heading'] : line.level === 'margin' ? ['dim-label'] : [],
        maxWidthChars: phone ? 12 : -1,
        ellipsize: phone ? Pango.EllipsizeMode.END : Pango.EllipsizeMode.NONE,
        singleLineMode: phone,
        tooltipText: phone ? line.label : null,
    });
}

function valueCell(value: number | null, line: BwaLine): Gtk.Label {
    const margin = line.level === 'margin';
    return new Gtk.Label({
        label: value == null ? '—' : margin ? pct(value) : eur(value),
        xalign: 1,
        halign: Gtk.Align.END,
        cssClasses: ['numeric', ...(emphasised(line) ? ['heading'] : []), ...(margin ? ['dim-label'] : [])],
    });
}

function clear(grid: Gtk.Grid): void {
    for (let cell = grid.get_first_child(); cell; cell = grid.get_first_child()) grid.remove(cell);
}

/** The column of the names, at the left edge of `grid`. */
function writeNames(grid: Gtk.Grid, lines: BwaLine[], phone: boolean): void {
    grid.attach(headerCell(_('Item'), false), 0, 0, 1, 1);
    for (const [i, line] of lines.entries()) grid.attach(nameCell(line, phone), 0, i + 1, 1, 1);
}

/** The months and the year, from column `first` on. */
function writeValues(grid: Gtk.Grid, { months, lines }: BwaResult, first: number): void {
    const year = first + months.length;
    for (const [i, m] of months.entries()) grid.attach(headerCell(monthName(m), true), first + i, 0, 1, 1);
    grid.attach(headerCell(_('Σ year'), true), year, 0, 1, 1);
    for (const [n, line] of lines.entries()) {
        for (const [i, v] of line.perMonth.entries()) grid.attach(valueCell(v, line), first + i, n + 1, 1, 1);
        grid.attach(valueCell(line.total, line), year, n + 1, 1, 1);
    }
}

export class BhBwaMatrix extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBwaMatrix',
                Template,
                InternalChildren: ['wide', 'table', 'phone', 'chips', 'items', 'scroller', 'months'],
            },
            this,
        );
    }

    declare private _wide: Gtk.ScrolledWindow;
    declare private _table: Gtk.Grid;
    declare private _phone: Gtk.Box;
    declare private _chips: BhFilterChips;
    declare private _items: Gtk.Grid;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _months: Gtk.Grid;

    private narrow: boolean;
    private bwa: BwaResult | null;
    private readonly onceSized: (action: () => void) => void;

    constructor() {
        super();
        this.narrow = false;
        this.bwa = null;
        this.onceSized = whenSized(this._scroller, this._months);
        onNarrow(this, (narrow) => {
            this._wide.set_visible(!narrow);
            this._phone.set_visible(narrow);
            if (narrow === this.narrow) return;
            this.narrow = narrow;
            if (this.bwa) this.fill(this.bwa);
        });
    }

    fill(bwa: BwaResult): void {
        this.bwa = bwa;
        for (const grid of [this._table, this._items, this._months]) clear(grid);
        if (!this.narrow) {
            writeNames(this._table, bwa.lines, false);
            writeValues(this._table, bwa, 1);
            return;
        }
        writeNames(this._items, bwa.lines, true);
        writeValues(this._months, bwa, 0);
        const current = bwaDefaultMonth(bwa.months);
        const chips = bwa.months.map((m) => ({ key: m, label: monthName(m) }));
        this._chips.fill(chips, current, (m) => this.scrollToMonth(m));
        // The table opens on the current month instead of January.
        this.onceSized(() => this.scrollToMonth(current));
    }

    private scrollToMonth(month: number): void {
        const index = this.bwa?.months.indexOf(month) ?? -1;
        if (index < 0) return;
        const adjustment = this._scroller.get_hadjustment();
        const target = bwaMonthScrollTarget({
            starts: Array.from({ length: index + 1 }, (_month, i) => this.columnStart(i)),
            value: adjustment.get_value(),
            page: adjustment.get_page_size(),
            upper: adjustment.get_upper(),
        });
        if (target !== null) adjustment.set_value(target);
    }

    /**
     * The middle of the gap before a column. Its header cell ends where the column ends, and that is read
     * from the screen: columns that should be equally wide are not on Android.
     */
    private columnStart(index: number): number {
        const header = index > 0 ? this._months.get_child_at(index - 1, 0) : null;
        const [known, before] = header?.compute_bounds(this._months) ?? [false, null];
        return known && before ? before.get_x() + before.get_width() + this._months.get_column_spacing() / 2 : 0;
    }
}

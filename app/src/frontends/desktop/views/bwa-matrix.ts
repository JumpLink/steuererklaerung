/** <BhBwaMatrix> — the BWA month by month: one wide table, or on a phone the months beside names that stay. */

import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import Pango from '@girs/pango-1.0';

import { eur, pct } from '../../../core/lib/format.ts';
import type { BwaLine, BwaResult } from '../data/auswertungen.ts';
import { _ } from '../i18n.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { bwaDefaultMonth, bwaMonthColumnStart, bwaMonthScrollTarget } from '../widgets/phone-rules.ts';
import { chipScroller } from '../widgets/responsive.ts';
import Template from './bwa-matrix.blp';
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
                InternalChildren: ['wide', 'table', 'phone', 'items', 'scroller', 'months'],
            },
            this,
        );
    }

    declare private _wide: Gtk.ScrolledWindow;
    declare private _table: Gtk.Grid;
    declare private _phone: Gtk.Box;
    declare private _items: Gtk.Grid;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _months: Gtk.Grid;

    private narrow: boolean;
    private bwa: BwaResult | null;
    private chips: Gtk.Widget | null;

    constructor() {
        super();
        this.narrow = false;
        this.bwa = null;
        this.chips = null;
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
        if (this.chips) this._phone.remove(this.chips);
        this.chips = chipScroller(this.monthChips(bwa.months));
        this._phone.prepend(this.chips);
        // The table opens on the current month instead of January.
        this.scrollOnceShown(bwaDefaultMonth(bwa.months));
    }

    private monthChips(months: number[]): Gtk.Box {
        const box = new Gtk.Box({ spacing: 6 });
        const current = bwaDefaultMonth(months);
        let group: Gtk.ToggleButton | null = null;
        for (const m of months) {
            const chip = new Gtk.ToggleButton({ label: monthName(m), active: m === current });
            if (group) chip.set_group(group);
            else group = chip;
            chip.connect('toggled', () => {
                if (chip.get_active()) this.scrollTo(m);
            });
            box.append(chip);
        }
        return box;
    }

    /**
     * Scrolling before the first map has no effect or is reset by GTK's own allocation, so wait for it
     * and then retry in idle until the table has a real width.
     */
    private scrollOnceShown(month: number): void {
        const { bwa } = this;
        const schedule = () => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (this.bwa !== bwa || !this.narrow) return GLib.SOURCE_REMOVE;
                const adjustment = this._scroller.get_hadjustment();
                if (adjustment.get_page_size() <= 0 || this._months.get_width() <= 0) return GLib.SOURCE_CONTINUE;
                this.scrollTo(month);
                return GLib.SOURCE_REMOVE;
            });
        };
        if (this._scroller.get_mapped()) return schedule();
        const handler = this._scroller.connect('map', () => {
            this._scroller.disconnect(handler);
            schedule();
        });
    }

    private scrollTo(month: number): void {
        const months = this.bwa?.months ?? [];
        const index = months.indexOf(month);
        if (index < 0) return;
        // All columns are equally wide. The width comes from the table and not from a header cell: the
        // cells are still settling at the first map, 18 px in a table that knows it is 1005 px wide.
        const spacing = this._months.get_column_spacing();
        const columns = months.length + 1; // and the year
        const cells = this._months.get_width() - (columns - 1) * spacing;
        const adjustment = this._scroller.get_hadjustment();
        const target = bwaMonthScrollTarget({
            start: bwaMonthColumnStart(index, cells / columns, spacing),
            value: adjustment.get_value(),
            page: adjustment.get_page_size(),
            upper: adjustment.get_upper(),
        });
        if (target !== null) adjustment.set_value(target);
    }
}

/**
 * <BhFilterChips> — a row of chips of which one is on, for a filter over a list.
 *
 * Two things a plain sideways scroller does not do, both from pictures of a phone: the row runs off
 * the edge with nothing to say that more exists, and a chip chosen by any other way than tapping it —
 * a restored view, an empty state's "show all" — stays off screen. So the edges fade while there is
 * content behind them ({@link undershoot}) and the chip that is on is scrolled into view
 * ({@link chipScrollTarget}). Neither costs a desktop anything, where the row fits.
 */

import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './filter-chips.blp?template';
import { chipScrollTarget, undershoot } from './phone-rules.ts';

export interface FilterChip<K> {
    key: K;
    label: string;
}

export class BhFilterChips extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhFilterChips',
                Template,
                InternalChildren: ['scroller', 'bar'],
                Properties: {
                    small: GObject.ParamSpec.boolean(
                        'small',
                        'small',
                        'Whether the chips are in small print',
                        GObject.ParamFlags.READWRITE,
                        false,
                    ),
                },
            },
            this,
        );
    }

    /** For a row that shares its line with buttons. */
    declare small: boolean;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _bar: Gtk.Box;
    private readonly chips: Map<unknown, Gtk.ToggleButton>;
    private choose: (key: unknown) => void;

    constructor() {
        super();
        this.chips = new Map();
        this.choose = () => {};
        const adjustment = this._scroller.get_hadjustment();
        // `changed` comes when the content or the viewport is resized, `value-changed` while scrolling.
        adjustment.connect('changed', () => this.fade());
        adjustment.connect('value-changed', () => this.fade());
    }

    /** Put these chips in place of the ones before; `choose` hears of every chip that goes on afterwards. */
    fill<K>(chips: readonly FilterChip<K>[], active: K, choose: (key: K) => void): void {
        for (const chip of this.chips.values()) this._bar.remove(chip);
        this.chips.clear();
        this.choose = () => {};
        let group: Gtk.ToggleButton | null = null;
        for (const { key, label } of chips) {
            const chip = new Gtk.ToggleButton({ label });
            // A button sets its own font weight, so the small print has to be said on each chip.
            if (this.small) chip.add_css_class('caption');
            chip.set_group(group);
            group ??= chip;
            chip.set_active(key === active);
            // The chip that goes off says so too; only the one that went on counts.
            chip.connect('toggled', () => {
                if (!chip.get_active()) return;
                this.reveal(chip);
                this.choose(key);
            });
            this._bar.append(chip);
            this.chips.set(key, chip);
        }
        this.choose = choose as (key: unknown) => void;
        // Nothing has a place yet, so the chip that is on is looked for after the first layout.
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this.fade();
            const chip = this.chips.get(active);
            if (chip?.get_active()) this.reveal(chip);
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Turn a chip on as if it had been pressed — also when it is on already, where GTK says nothing. */
    select(key: unknown): void {
        const chip = this.chips.get(key);
        if (!chip) return;
        if (chip.get_active()) this.choose(key);
        else chip.set_active(true);
    }

    private fade(): void {
        const adjustment = this._scroller.get_hadjustment();
        const edges = undershoot(adjustment.get_value(), adjustment.get_page_size(), adjustment.get_upper());
        for (const side of ['start', 'end'] as const) {
            if (edges[side]) this._scroller.add_css_class(`undershoot-${side}`);
            else this._scroller.remove_css_class(`undershoot-${side}`);
        }
    }

    private reveal(chip: Gtk.ToggleButton): void {
        const [ok, bounds] = chip.compute_bounds(this._bar);
        if (!ok) return;
        const adjustment = this._scroller.get_hadjustment();
        const target = chipScrollTarget({
            start: bounds.get_x(),
            size: bounds.get_width(),
            value: adjustment.get_value(),
            page: adjustment.get_page_size(),
            upper: adjustment.get_upper(),
        });
        if (target !== null) adjustment.set_value(target);
    }
}

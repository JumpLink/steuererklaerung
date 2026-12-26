/**
 * A settings group with one expander per entry (an asset, a private share, …) and a button that adds
 * one. The whole list is written on every change, so the blocks beside it in the file stay untouched.
 */

import type Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import type Gtk from '@girs/gtk-4.0';

/** One entry on screen. Filling it must not call `onChanged`; the list sets the callbacks afterwards. */
export interface PostenRow<T> extends Adw.ExpanderRow {
    value: T;
    onChanged: (() => void) | null;
    onRemove: (() => void) | null;
}

/** A held spin button fires for every step; only the value it stops at is worth a write. */
const SETTLED_MS = 350;

export class PostenListe<T> {
    private rows: Array<PostenRow<T>> = [];
    private pending = 0;

    constructor(
        private readonly group: Adw.PreferencesGroup,
        /** The row that adds an entry; it stays below the entries. */
        private readonly add: Gtk.Widget,
        private readonly create: () => PostenRow<T>,
        private readonly write: (values: T[]) => void,
    ) {}

    fill(values: readonly T[]): void {
        this.group.remove(this.add);
        for (const value of values) this.append(value);
        this.group.add(this.add);
    }

    /** Add an entry the person just asked for, and store it. */
    addNew(value: T): void {
        this.group.remove(this.add);
        this.append(value);
        this.group.add(this.add);
        this.changed();
    }

    private append(value: T): void {
        const row = this.create();
        row.value = value;
        row.onChanged = () => this.changed();
        row.onRemove = () => {
            this.rows = this.rows.filter((other) => other !== row);
            this.group.remove(row);
            this.changed();
        };
        this.rows.push(row);
        this.group.add(row);
    }

    private changed(): void {
        if (this.pending) GLib.Source.remove(this.pending);
        this.pending = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLED_MS, () => {
            this.pending = 0;
            this.write(this.rows.map((row) => row.value));
            return GLib.SOURCE_REMOVE;
        });
    }
}

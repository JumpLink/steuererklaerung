/**
 * The fields of a settings group: what they show, and what is written when a person changes one.
 *
 * A text applies on Enter or the checkmark, a number once the person stops changing it, a choice and a
 * switch at once. Filling a field never writes. Every write goes through the save contract of the view
 * ({@link SettingsHost.saveWith}).
 */

import type Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';

import type { SettingsHost } from './settings-host.ts';

/**
 * Long enough to swallow the auto-repeat of a held spin button (each step a write of the whole file and
 * a toast), short enough that letting go and closing the window at once still writes.
 */
const SETTLED_MS = 350;

export class Formular {
    constructor(
        private readonly settings: SettingsHost,
        /** Every figure of the year may change with these fields. */
        private readonly changesFigures = true,
    ) {}

    /** Write, and tell the person how it went. */
    save(write: () => unknown): void {
        this.settings.saveWith(write, { clearCache: this.changesFigures });
    }

    text(row: Adw.EntryRow, value: string | null | undefined, write: (text: string) => unknown): void {
        row.set_text(value ?? '');
        row.set_show_apply_button(true);
        row.connect('apply', () => this.changed(() => write((row.get_text() ?? '').trim())));
    }

    number(row: Adw.SpinRow, value: number | null | undefined, write: (value: number) => unknown): void {
        row.set_value(value ?? 0);
        let pending = 0;
        row.connect('notify::value', () => {
            if (pending) GLib.Source.remove(pending);
            pending = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLED_MS, () => {
                pending = 0;
                this.changed(() => write(row.get_value()));
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    choice(row: Adw.ComboRow, index: number, write: (index: number) => unknown): void {
        row.set_selected(Math.max(0, index));
        row.connect('notify::selected', () => this.changed(() => write(row.get_selected())));
    }

    toggle(row: Adw.SwitchRow, on: boolean, write: (on: boolean) => unknown): void {
        row.set_active(on);
        row.connect('notify::active', () => this.changed(() => write(row.get_active())));
    }

    private changed(write: () => unknown): void {
        if (!this.settings.isFilling()) this.save(write);
    }
}

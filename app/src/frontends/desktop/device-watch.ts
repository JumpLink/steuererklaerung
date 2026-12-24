/**
 * Watches the files of the device node and tells the window what changed: the devices and the state
 * of the copy, or the books themselves. Works the same whether the window's own child or
 * `steuer serve` writes them.
 */

import { mkdirSync } from 'node:fs';

import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';

import { devicesDir } from '../../core/devices/index.ts';
import { BOOKS_CHANGED_FILE } from '../../core/vault/index.ts';

/** The files that say who is paired and connected, and how current a copy is. */
const DEVICE_FILES = ['devices.json', 'presence.json', 'vault.json', 'sync.json'];
/** One received state writes several files; the window reads once. */
const SETTLE_MS = 300;

export interface DeviceWatchHandlers {
    /** Devices, role, transfer or waiting changes. */
    devicesChanged(): void;
    /** The books were changed by another device: everything shown is old. */
    booksChanged(): void;
}

export class DeviceWatch {
    #monitor: Gio.FileMonitor | null = null;
    #timer = 0;
    #books = false;

    constructor(private readonly handlers: DeviceWatchHandlers) {}

    start(dir: string = devicesDir()): void {
        try {
            // A monitor of a missing directory reports nothing on some systems, also not later.
            mkdirSync(dir, { recursive: true, mode: 0o700 });
            this.#monitor = Gio.File.new_for_path(dir).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this.#monitor.connect('changed', (_monitor, file, other) => {
                this.#seen([file?.get_basename(), other?.get_basename()]);
            });
        } catch (err) {
            console.error(`[devices] not watching: ${err instanceof Error ? err.message : err}`);
        }
    }

    stop(): void {
        this.#monitor?.cancel();
        this.#monitor = null;
        if (this.#timer) GLib.Source.remove(this.#timer);
        this.#timer = 0;
    }

    #seen(names: (string | null | undefined)[]): void {
        const books = names.includes(BOOKS_CHANGED_FILE);
        if (!books && !names.some((name) => name && DEVICE_FILES.includes(name))) return;
        this.#books ||= books;
        if (this.#timer) return;
        this.#timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
            this.#timer = 0;
            const changed = this.#books;
            this.#books = false;
            if (changed) this.handlers.booksChanged();
            this.handlers.devicesChanged();
            return GLib.SOURCE_REMOVE;
        });
    }
}

/** Filling a list that grows with the years without holding the window. */

import GLib from '@girs/glib-2.0';

/** Rows that are built at once: more than any window shows. */
const AT_ONCE = 25;
/** How long a turn of the main loop builds rows after that (ms), so that the window paints and answers in between. */
const TURN = 12;

/**
 * Fills a list: the first rows at once, the rest while nothing else is to be done. Building and laying out
 * some hundred rows in one go holds the window for half a second.
 */
export class LongList {
    /** The source that builds the rest, 0 when there is none. */
    private rest = 0;

    /** Build a row for each item and hand the rows to `put`, some at a time. Drops what an earlier call left. */
    fill<T, Row>(items: readonly T[], build: (item: T) => Row, put: (rows: Row[]) => void): void {
        this.stop();
        put(items.slice(0, AT_ONCE).map(build));
        let next = AT_ONCE;
        if (next >= items.length) return;
        this.rest = GLib.idle_add(GLib.PRIORITY_LOW, () => {
            // Date, because the GLib of the browser has no clock.
            const until = Date.now() + TURN;
            const rows: Row[] = [];
            do rows.push(build(items[next++]));
            while (next < items.length && Date.now() < until);
            put(rows);
            if (next < items.length) return GLib.SOURCE_CONTINUE;
            this.rest = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Do not build what is still missing. */
    stop(): void {
        if (this.rest) GLib.source_remove(this.rest);
        this.rest = 0;
    }
}

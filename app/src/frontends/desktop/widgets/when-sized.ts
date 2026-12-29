/** Scrolling to a place that is asked for before the scroller, or what is in it, has a size. */

import GLib from '@girs/glib-2.0';
import type Gtk from '@girs/gtk-4.0';

/**
 * Call the returned function with what to do once `scroller` and `content` have a size; what was asked
 * for before and is still waiting is dropped. On a page nobody looks at that may be never, so this waits
 * for the scroller to announce a size and does not keep asking: that held a phone at full load.
 */
export function whenSized(scroller: Gtk.ScrolledWindow, content: Gtk.Widget): (action: () => void) => void {
    const adjustment = scroller.get_hadjustment();
    let waiting: (() => void) | null = null;
    let scheduled = false;
    const look = (): void => {
        if (!waiting || scheduled) return;
        scheduled = true;
        // Not from inside the layout pass that announced the size, which would set the position back.
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            scheduled = false;
            if (!waiting || adjustment.get_page_size() <= 0 || content.get_width() <= 0) return GLib.SOURCE_REMOVE;
            const action = waiting;
            waiting = null;
            action();
            return GLib.SOURCE_REMOVE;
        });
    };
    adjustment.connect('changed', look);
    return (action) => {
        waiting = action;
        look();
    };
}

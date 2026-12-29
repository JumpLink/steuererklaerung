/** Scrolling that waits for a size: done once, the last wish counts, and no asking without end. */

import type Gtk from '@girs/gtk-4.0';
import { describe, expect, it } from '@gjsify/unit';

import { whenSized } from '../../../src/frontends/desktop/widgets/when-sized.ts';

function fakeScroller() {
    const state = { page: 0, width: 0, asked: 0 };
    let changed = (): void => {};
    const adjustment = {
        connect: (_signal: string, handler: () => void) => {
            changed = handler;
            return 1;
        },
        get_page_size: () => {
            state.asked++;
            return state.page;
        },
    };
    const scroller = { get_hadjustment: () => adjustment } as unknown as Gtk.ScrolledWindow;
    const content = { get_width: () => state.width } as unknown as Gtk.Widget;
    return { state, onceSized: whenSized(scroller, content), changed: () => changed() };
}

/** Long enough for hundreds of turns of an idle loop, which is what must not happen here. */
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 50));

export default async () => {
    await describe('whenSized', async () => {
        await it('asks once and then waits, on a page that never gets a size', async () => {
            const { state, onceSized } = fakeScroller();
            let done = 0;
            onceSized(() => done++);
            await settle();
            expect(done).toBe(0);
            expect(state.asked).toBe(1);
        });

        await it('does it once when the size comes, and only what was asked for last', async () => {
            const { state, onceSized, changed } = fakeScroller();
            const done: string[] = [];
            onceSized(() => done.push('January'));
            onceSized(() => done.push('December'));
            await settle();
            Object.assign(state, { page: 300, width: 800 });
            changed();
            changed();
            await settle();
            changed();
            await settle();
            expect(done).toStrictEqual(['December']);
        });

        await it('does it right away when the size is known', async () => {
            const { state, onceSized } = fakeScroller();
            Object.assign(state, { page: 300, width: 800 });
            let done = 0;
            onceSized(() => done++);
            await settle();
            expect(done).toBe(1);
        });
    });
};

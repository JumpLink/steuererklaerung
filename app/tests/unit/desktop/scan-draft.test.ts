/** The pages of a scan before it is saved, with a fake worker. */
import { describe, expect, it } from '@gjsify/unit';

import { WHOLE, type Corners } from '@steuererklaerung/scan';

import { setCoreTranslator } from '../../../src/core/lib/i18n.ts';
import { ScanDraft } from '../../../src/frontends/desktop/scan/draft.ts';
import type { ScanApi } from '../../../src/frontends/desktop/scan/protocol.ts';
import { WorkerClient } from '../../../src/frontends/desktop/worker/client.ts';
import { guard } from '../../../src/frontends/desktop/worker/reply.ts';

const FOUND: Corners = [
    { x: 0.1, y: 0.1 },
    { x: 0.9, y: 0.1 },
    { x: 0.9, y: 0.9 },
    { x: 0.1, y: 0.9 },
];
const picture = { jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 10, height: 14 };

const PHOTO = new Uint8Array([1]);
const NO_PAPER = new Uint8Array([2]);
const BROKEN = new Uint8Array([3]);

function fake() {
    const calls: string[] = [];
    const api: ScanApi = {
        open: (id, file) =>
            guard(async () => {
                if (file === BROKEN) throw new Error('unreadable');
                calls.push(`open ${id}`);
                return { photo: picture, corners: file === NO_PAPER ? null : FOUND };
            }),
        preview: (id, edit) => guard(async () => (calls.push(`preview ${id} ${edit.look}`), picture)),
        finish: (id, edit) => guard(async () => ({ ...picture, text: `${id} ${edit.turn}`, words: [] })),
        close: async (id) => void calls.push(`close ${id}`),
    };
    return { draft: new ScanDraft(new WorkerClient(() => ({ api, close: () => undefined }), 1000)), calls };
}

export default async () => {
    await describe('ScanDraft', async () => {
        await it('starts from the paper that was found, else from the whole photo', async () => {
            const { draft } = fake();
            expect((await draft.add(PHOTO)).edit).toStrictEqual({ corners: FOUND, turn: 0, look: 'colour' });
            const second = await draft.add(NO_PAPER);
            expect(second.found).toBe(null);
            expect(second.edit.corners).toStrictEqual(WHOLE);
        });

        await it('keeps the whole page of a scanner, and still offers what was found', async () => {
            const page = await fake().draft.add(PHOTO, { whole: true });
            expect(page.edit.corners).toStrictEqual(WHOLE);
            expect(page.found).toStrictEqual(FOUND);
            expect(page.unsure).toBe(false);
        });

        await it('gives a new page the look of the page before it', async () => {
            const { draft } = fake();
            (await draft.add(PHOTO)).edit.look = 'grey';
            expect((await draft.add(PHOTO)).edit.look).toBe('grey');
        });

        await it('translates the errors of the worker', async () => {
            const { draft } = fake();
            setCoreTranslator({ gettext: (id) => `de:${id}`, ngettext: (one) => one, pgettext: (_context, id) => id });
            let message = '';
            await draft.add(BROKEN).catch((err: Error) => (message = err.message));
            setCoreTranslator(null);
            expect(message).toBe('de:unreadable');
        });

        await it('adds no page for a photo that cannot be read', async () => {
            const { draft } = fake();
            let message = '';
            await draft.add(BROKEN).catch((err: Error) => (message = err.message));
            expect(message).toBe('unreadable');
            expect(draft.pages.length).toBe(0);
        });

        await it('removes a page and forgets its photo', async () => {
            const { draft, calls } = fake();
            const first = await draft.add(PHOTO);
            await draft.add(PHOTO);
            await draft.remove(first);
            expect(draft.pages.map(({ id }) => id)).toStrictEqual(['page-2']);
            expect(calls.at(-1)).toBe('close page-1');
        });

        await it('makes one PDF with the pages and their text in order', async () => {
            const { draft } = fake();
            await draft.add(PHOTO);
            (await draft.add(PHOTO)).edit.turn = 1;
            const told: number[] = [];
            const { pdf, text } = await draft.finish((number) => told.push(number));
            expect(told).toStrictEqual([1, 2]);
            expect(text).toBe('page-1 0\n\npage-2 1');
            expect(String.fromCharCode(...pdf).includes('/Count 2')).toBe(true);
        });
    });
};

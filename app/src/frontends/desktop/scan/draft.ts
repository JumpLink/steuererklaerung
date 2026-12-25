/** The pages of a scan before it is saved: which photos, and what the person corrected. No GTK. */

import { buildPdf, WHOLE, type Corners, type PageEdit } from '@steuererklaerung/scan';

import { _ } from '../../../core/lib/i18n.ts';
import type { WorkerClient } from '../worker/client.ts';
import type { Reply } from '../worker/reply.ts';
import type { Picture, ScanApi } from './protocol.ts';

export interface DraftPage {
    readonly id: string;
    readonly photo: Picture;
    /** What the search for the paper gave; null when it found none. */
    readonly found: Corners | null;
    /** A photo without a paper in sight: the person has to place the corners. */
    readonly unsure: boolean;
    edit: PageEdit;
}

export interface FinishedScan {
    pdf: Uint8Array;
    text: string;
}

export class ScanDraft {
    readonly pages: DraftPage[] = [];
    private count = 0;

    constructor(private readonly worker: Pick<WorkerClient<ScanApi>, 'call'>) {}

    /** The worker has no catalogue: its errors come in English and are translated here. */
    private async ask<T>(run: (api: ScanApi) => Promise<Reply<T>>): Promise<T> {
        try {
            return await this.worker.call(run);
        } catch (err) {
            throw err instanceof Error ? new Error(_(err.message), { cause: err }) : err;
        }
    }

    /**
     * Add a photo as the last page. It takes over the look of the page before it. A page from a scanner
     * is `whole`: it has no table around it, and what looks like a paper on it may be a part of the page.
     */
    async add(file: string | Uint8Array, { whole = false } = {}): Promise<DraftPage> {
        const id = `page-${++this.count}`;
        const { photo, corners } = await this.ask((api) => api.open(id, file));
        const look = this.pages.at(-1)?.edit.look ?? 'colour';
        const edit = { corners: (!whole && corners) || WHOLE, turn: 0, look } satisfies PageEdit;
        const page: DraftPage = { id, photo, found: corners, unsure: !whole && !corners, edit };
        this.pages.push(page);
        return page;
    }

    async remove(page: DraftPage): Promise<void> {
        this.pages.splice(this.pages.indexOf(page), 1);
        await this.ask(async (api) => {
            await api.close(page.id);
            return { ok: true, value: undefined };
        });
    }

    preview({ id, edit }: DraftPage): Promise<Picture> {
        return this.ask((api) => api.preview(id, edit));
    }

    /** Make the PDF. `onPage` is told the number of the page that is worked on. */
    async finish(onPage: (number: number) => void): Promise<FinishedScan> {
        const finished = [];
        for (const { id, edit } of this.pages) {
            onPage(finished.length + 1);
            finished.push(await this.ask((api) => api.finish(id, edit)));
        }
        return { pdf: buildPdf(finished), text: finished.map(({ text }) => text).join('\n\n') };
    }
}

/**
 * What crosses the thread boundary between the window and the scan worker.
 *
 * A photo stays in the worker under its id, because on GJS every message is JSON: only finished JPEGs
 * and the person's corrections travel.
 */

import type { Corners, PageEdit, PageText } from '@steuererklaerung/scan';

import type { Reply } from '../worker/reply.ts';

export interface Picture {
    jpeg: Uint8Array;
    width: number;
    height: number;
}

export interface OpenedPhoto {
    /** The photo, small enough for the screen. */
    photo: Picture;
    /** Where the paper lies; null when it was not found. */
    corners: Corners | null;
}

export type FinishedPage = Picture & PageText;

export interface ScanApi {
    /** Take in a photo: the path of a file, or its bytes. */
    open(id: string, file: string | Uint8Array): Promise<Reply<OpenedPhoto>>;
    /** The page with the corrections, small enough for the screen. */
    preview(id: string, edit: PageEdit): Promise<Reply<Picture>>;
    /** The page in full size, with its text. */
    finish(id: string, edit: PageEdit): Promise<Reply<FinishedPage>>;
    close(id: string): Promise<void>;
}

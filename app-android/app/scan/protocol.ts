/**
 * What crosses the thread boundary between the window and the scan worker. NativeScript sends messages
 * as JSON, so pictures stay in files and only their paths travel.
 */
import type { Corners } from '../../../packages/scan/src/corners.ts';
import type { PageEdit } from '../../../packages/scan/src/page.ts';

export interface Picture {
    path: string;
    width: number;
    height: number;
}

export interface ScanApi {
    /** Take in a photo: a version of it for the screen, and where the paper lies (null: not found). */
    open(id: string, path: string): Promise<{ photo: Picture; corners: Corners | null }>;
    /** The page with the corrections, for the screen. */
    preview(id: string, edit: PageEdit): Promise<Picture>;
    /** All pages in full size as one PDF; returns its path. */
    finish(pages: { id: string; edit: PageEdit }[]): Promise<string>;
}

export interface Request {
    call: number;
    method: keyof ScanApi;
    args: unknown[];
}

export type Answer = { call: number; value: unknown } | { call: number; error: string };

/** What a person can change about a page, and the page that comes out of it. */

import { clean, type Look } from './clean.ts';
import { straighten, type Corners } from './corners.ts';
import { fitWithin, rotate, type Pixels, type Turn } from './pixels.ts';

export interface PageEdit {
    corners: Corners;
    turn: Turn;
    look: Look;
}

/** `longest` limits the longer side, in pixels. */
export function makePage(photo: Pixels, { corners, turn, look }: PageEdit, longest: number): Pixels {
    return clean(rotate(fitWithin(straighten(photo, corners), longest), turn), look);
}

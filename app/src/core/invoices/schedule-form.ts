/**
 * What the form of a recurring invoice works out: the id of a new schedule and its service period.
 *
 * Slug ids rather than random ones: an id appears in the manifest a human reads and in the reminder
 * a human acts on, and `musterkunde-hosting` says what `rec_7f3a` does not. Collisions get a
 * numeric suffix instead of an error — being asked to invent a unique id is not a task for the
 * person who just wants to bill their customer again next year.
 */

import { shiftDate } from '@steuererklaerung/shared';
import { _, fmt } from '../lib/i18n.ts';
import { addMonths } from './recurring.ts';

/** `Musterkunde GmbH` + `Hosting` → `musterkunde-gmbh-hosting`. */
export function slugForSchedule(customer: string, description?: string): string {
    const raw = [customer, description].filter(Boolean).join(' ');
    const slug = raw
        .toLowerCase()
        .replace(/[äöüß]/g, (c) => ({ ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' })[c] ?? c)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);
    return slug || 'rechnung';
}

/** A slug not yet taken in `existing`; `-2`, `-3`, … on collision. */
export function uniqueScheduleId(base: string, existing: readonly string[]): string {
    const taken = new Set(existing);
    if (!taken.has(base)) return base;
    for (let n = 2; n < 1000; n++) {
        const candidate = `${base}-${n}`;
        if (!taken.has(candidate)) return candidate;
    }
    throw new Error(fmt(_('No free id found for “{base}”.'), { base }));
}

/**
 * The service period following `period`, `intervalMonths` later.
 *
 * Month arithmetic, not 365 days: a yearly schedule starting 2025-02-01 must land on 2026-02-01,
 * and adding days drifts by one every leap year. The end is the day before the next start, so
 * consecutive periods touch without overlapping — an overlap would bill one day twice.
 */
export function nextPeriod(
    period: { start: string; end: string },
    intervalMonths: number,
): { start: string; end: string } {
    const start = addMonths(period.start, intervalMonths);
    const end = shiftDate(addMonths(start, intervalMonths), -1);
    return { start, end };
}

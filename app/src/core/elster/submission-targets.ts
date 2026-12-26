/** Which returns of a year can be sent to ELSTER. Pure: the page asks for the state of exactly these. */

import type { FilingFormType } from '@steuererklaerung/store';

/**
 * One thing that can be filed: a form, plus the period when the form is PERIODIC.
 *
 * The overview used to take bare form types, which works only while every form is annual. A USt-VA
 * year is four (or twelve) separate filings with separate snapshots, sign-offs and gates — one row
 * per form could not express that, and asking for `ustva` unscoped answers with whichever period
 * was captured last.
 */
export interface SubmissionTarget {
    form: FilingFormType;
    /** `2025-Q1` / `2025-03` for a USt-VA; omit for the annual forms. */
    period?: string;
}

/** The forms shown in the annual submission overview (est is entered by hand in ELSTER; ustva is quarterly). */
export type AnnualPlanForm = 'euer' | 'uste' | 'gewst' | 'feststellung' | 'est';

/** Keep only the snapshot-able annual forms of a plan, in filing order. Since the ESt has an E10-XML
 *  builder + snapshot, `est` is snapshot-/submit-able too (a privat entity). */
export function snapshotFormsFromPlan(forms: readonly AnnualPlanForm[]): FilingFormType[] {
    const order: FilingFormType[] = ['feststellung', 'euer', 'uste', 'gewst', 'est'];
    return order.filter((f) => forms.includes(f as AnnualPlanForm));
}

/**
 * The USt-VA targets of a year — one per period the entity actually files.
 *
 * Read from the entity's own ELSTER period, because that is where its filing rhythm is declared:
 * a monthly filer gets twelve rows, a quarterly one four. Guessing quarters for a monthly filer
 * would offer three periods that do not exist for them.
 */
export function ustvaTargetsForYear(year: number, period: { quarter?: number; month?: number }): SubmissionTarget[] {
    if (period.month != null) {
        return Array.from({ length: 12 }, (_, i) => ({
            form: 'ustva' as const,
            period: `${year}-${String(i + 1).padStart(2, '0')}`,
        }));
    }
    return [1, 2, 3, 4].map((q) => ({ form: 'ustva' as const, period: `${year}-Q${q}` }));
}

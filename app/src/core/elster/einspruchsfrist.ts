/**
 * The last day to object to a Steuerbescheid, estimated from the date on it. Sources and limits:
 * docs/references/tax-sources.md, „Einspruchsfrist".
 */

import { _ } from '../lib/i18n.ts';
import { addOneMonthClamped, shiftToBusinessDay } from './steuerzahlungen.ts';

/** Days until a notice counts as received (§ 122 Abs. 2 Nr. 1, Abs. 2a, § 122a Abs. 4 AO). */
const BEKANNTGABE_TAGE = 4;
/** The four days apply to notices sent after 2024; it was three days before. */
const VIER_TAGE_AB = '2025-01-01';

/**
 * `sentOn` is the day the notice was posted or made available, which is normally the date on it.
 * Public holidays are not modelled: they only move the real end to a later day.
 */
export function einspruchsfrist(sentOn: string): string {
    if (sentOn < VIER_TAGE_AB) {
        throw new Error(_('For a notice from before 2025 the objection deadline has to be given.'));
    }
    const received = new Date(`${sentOn}T00:00:00Z`);
    received.setUTCDate(received.getUTCDate() + BEKANNTGABE_TAGE);
    const bekanntgabe = shiftToBusinessDay(received.toISOString().slice(0, 10));
    return shiftToBusinessDay(addOneMonthClamped(bekanntgabe));
}

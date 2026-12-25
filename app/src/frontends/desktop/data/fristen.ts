/**
 * Fristen data for the native app — four layers, same as the actions:
 *   • open letters, notices and notes of the filed returns, via `listFilingEvents`;
 *   • reactive open items (Paperless docs with payment_status=offen), via `listOpenItems`;
 *   • proactive Steuertermine (Regelfristen from the ELSTER configs), via `listSteuertermine`;
 *   • open tax payments (filed but unpaid, from the filing register), via `listOffeneSteuerzahlungen`.
 * Global (not per entity-year): the one "damit ich sowas nicht vergesse" overview. Async (the
 * open-items layer fetches Paperless; the others are local config/register reads).
 */

import { type FilingEventItem, listFilingEvents } from '../../../core/actions/filing-events.ts';
import { listOpenItems, type OpenItem } from '../../../core/actions/fristen.ts';
import { listSteuertermine } from '../../../core/actions/steuertermine.ts';
import { listOffeneSteuerzahlungen } from '../../../core/actions/steuerzahlungen.ts';
import type { SteuerTermin } from '../../../core/elster/steuertermine.ts';
import type { OffeneSteuerzahlung } from '../../../core/elster/steuerzahlungen.ts';
import { errorText } from '../error-text.ts';

export type { FilingEventItem, OpenItem, SteuerTermin, OffeneSteuerzahlung };

export interface FristenData {
    letters: FilingEventItem[];
    openItems: OpenItem[];
    steuertermine: SteuerTermin[];
    steuerzahlungen: OffeneSteuerzahlung[];
    /** Per-layer failure messages, keyed by layer. Absent keys succeeded. */
    errors: Partial<Record<'letters' | 'openItems' | 'steuertermine' | 'steuerzahlungen', string>>;
}

/** Run one layer, turning a failure into a message instead of letting it take the others down. */
async function layer<T>(load: () => Promise<T> | T, fallback: T): Promise<{ value: T; error?: string }> {
    try {
        return { value: await load() };
    } catch (err) {
        return { value: fallback, error: errorText(err) };
    }
}

/**
 * Load all layers, ranked by urgency.
 *
 * Each layer settles INDEPENDENTLY. `Promise.all` was wrong here in a way that only shows once the
 * view exists: the open-items layer talks to Paperless, the others read local config and the
 * filing register — so an unreachable or unconfigured Paperless took down the tax deadlines too,
 * and the one screen whose whole job is "damit ich das nicht vergesse" showed nothing at all.
 * A dead network must cost you the layer that needs the network, and nothing else.
 */
export async function loadFristen(): Promise<FristenData> {
    const [letters, open, termine, zahlungen] = await Promise.all([
        layer<FilingEventItem[]>(() => listFilingEvents({ open: true }), []),
        layer<OpenItem[]>(() => listOpenItems(), []),
        layer<SteuerTermin[]>(() => listSteuertermine(), []),
        layer<OffeneSteuerzahlung[]>(() => listOffeneSteuerzahlungen(), []),
    ]);
    const errors: FristenData['errors'] = {};
    if (letters.error) errors.letters = letters.error;
    if (open.error) errors.openItems = open.error;
    if (termine.error) errors.steuertermine = termine.error;
    if (zahlungen.error) errors.steuerzahlungen = zahlungen.error;
    return {
        letters: letters.value,
        openItems: open.value,
        steuertermine: termine.value,
        steuerzahlungen: zahlungen.value,
        errors,
    };
}

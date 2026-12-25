/**
 * The filing register for the native app — recording that a declaration was submitted or paid.
 *
 * The register is what stops the proactive Steuertermine layer from nagging forever: a period
 * marked eingereicht/bezahlt drops out of the list. It was CLI- and MCP-only, so from the app the
 * Fristen list could only ever be READ — and a list of deadlines you cannot tick off is a list you
 * stop looking at.
 *
 * A thin adapter over `core/actions/filings.ts`, in the same shape as the other data modules.
 */

import { listFilings } from '../../../core/actions/filings.ts';
import { manifestEntities } from '../../../core/actions/steuerzahlungen.ts';
import { abgabeLabel } from '../../../core/elster/splitbuchung.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { Filing, FilingInput } from '@steuererklaerung/store';

export type { Filing, FilingInput };

/** Record (or merge into) one register entry. The write goes through the command layer. */
export async function saveFiling(input: FilingInput): Promise<Filing> {
    return (await runAction('record_filing', input, { origin: 'desktop' })) as Filing;
}

/** Every register entry, newest period first. */
export function loadFilings(opts: { entityId?: string; year?: number } = {}): Filing[] {
    return listFilings(opts);
}

/** The filed returns a letter can be about, newest period first. */
export function loadFilingChoices(): (Pick<Filing, 'entityId' | 'kind' | 'period'> & { label: string })[] {
    const entities = manifestEntities();
    return listFilings()
        .filter((f) => f.filedAt)
        .map(({ entityId, kind, period }) => {
            const name = entities.find((e) => e.ids.includes(entityId))?.entityName ?? entityId;
            return { entityId, kind, period, label: `${abgabeLabel(kind, period)} · ${name}` };
        });
}

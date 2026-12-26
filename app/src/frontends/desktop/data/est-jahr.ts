/** Writes into one block of one year of the private return, without touching what stands beside it. */

import type { AppEntity } from '../entities.ts';
import { mutateEst, readEntitySection, type EstConfig } from './settings.ts';

export type EstJahrBlock =
    | 'vorsorge'
    | 'werbungskosten'
    | 'par35a_manuell'
    | 'lohnersatz'
    | 'entlastung_alleinerziehende';

/**
 * Merge `patch` into `jahre[year].<block>`. A JSON merge patch replaces an ARRAY as a whole, so changing
 * one year means writing the whole list back. The list is read from the file the patch goes to, so the
 * merge sees what is stored and not what a view read some time ago. A year without an entry gets one
 * (`bruttoarbeitslohn` is required).
 */
export function mergeEstJahr(
    entity: AppEntity,
    year: number,
    block: EstJahrBlock,
    patch: Record<string, unknown>,
): Promise<EstConfig> {
    const stored = readEntitySection(entity.id, 'est').jahre;
    const jahre = Array.isArray(stored) ? (stored as Array<Record<string, unknown>>) : [];
    const entry = jahre.find((j) => j.jahr === year) ?? { jahr: year, bruttoarbeitslohn: 0 };
    if (!jahre.includes(entry)) jahre.push(entry);
    entry[block] = { ...(entry[block] as Record<string, unknown> | undefined), ...patch };
    return mutateEst(entity, { jahre });
}

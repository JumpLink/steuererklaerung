/**
 * The Anlageverzeichnis of an entity: the ONE write path for `adjustments.anlageverzeichnis`, shared by
 * the settings and the Steuer-Hub "Anlagen" tab. Every sibling adjustment block survives untouched.
 */

import type { AppEntity } from '../entities.ts';
import { mutateElster, readEntitySection, type ElsterAnlagegut, type ElsterConfig } from './settings.ts';

/** Store the whole list; returns the freshly validated config for the caller to render. */
export async function saveAnlageverzeichnis(entity: AppEntity, list: ElsterAnlagegut[]): Promise<ElsterConfig> {
    return mutateElster(entity, { adjustments: { anlageverzeichnis: list } });
}

/**
 * Append ONE asset. Reads the CURRENT list from the file, not a possibly-stale snapshot, so an edit made
 * in the settings meanwhile is never clobbered.
 */
export async function appendAnlagegut(entity: AppEntity, item: ElsterAnlagegut): Promise<ElsterConfig> {
    const adj = readEntitySection(entity.id, 'elster').adjustments as { anlageverzeichnis?: unknown } | undefined;
    const current = Array.isArray(adj?.anlageverzeichnis) ? (adj.anlageverzeichnis as ElsterAnlagegut[]) : [];
    return saveAnlageverzeichnis(entity, [...current, item]);
}

/** A fresh, schema-valid asset for a form to fill. */
export function newAnlage(): ElsterAnlagegut {
    return {
        id: `anlage-${Date.now().toString(36)}`,
        bezeichnung: '',
        anschaffung: '',
        ahk: 0,
        nutzungsdauer_jahre: 1,
        restbuchwert_anfang: 0,
        erinnerungswert: 0,
        art: 'beweglich',
    };
}

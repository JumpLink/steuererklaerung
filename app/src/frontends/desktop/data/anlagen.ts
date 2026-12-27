/**
 * The Anlageverzeichnis of an entity: the ONE write path for `adjustments.anlageverzeichnis`, shared by
 * the settings and the Steuer-Hub "Anlagen" tab. Every sibling adjustment block survives untouched.
 */

import type { AppEntity } from '../entities.ts';
import { mutateElster, type ElsterAnlagegut, type ElsterConfig } from './settings.ts';

/** Store the whole list; returns the freshly validated config for the caller to render. */
export async function saveAnlageverzeichnis(entity: AppEntity, list: ElsterAnlagegut[]): Promise<ElsterConfig> {
    return mutateElster(entity, { adjustments: { anlageverzeichnis: list } });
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

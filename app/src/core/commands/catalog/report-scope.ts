/**
 * Which entity, which tax config, which accounts and which period a tax action works on — for the
 * reports, the XML builds, the ERiC checks and the files alike, so two of them can never answer for
 * two different scopes.
 */

import { z } from 'zod';

import { transactionsSummary } from '../../actions/transactions.ts';
import { loadManifest } from '../../config/manifest.ts';
import { getManifestPath } from '../../config/index.ts';
import { resolveEntity } from '../../config/accessors.ts';
import { defaultEntityFor, requireEntity, resolveEntityAccounts } from '../../config/entities.ts';
import type { ElsterConfig } from '../../config/schema/elster.ts';
import type { EstConfig } from '../../config/schema/est.ts';

export const taxYearSchema = z.number().int().min(1990).max(2100).describe('The tax year, e.g. 2025.');

export const quarterSchema = z.number().int().min(1).max(4).optional().describe('USt-VA only: the quarter, 1 to 4.');

export const monthSchema = z
    .number()
    .int()
    .min(1)
    .max(12)
    .optional()
    .describe('USt-VA only: the month, 1 to 12, instead of a quarter.');

/** The account scope of a tax action: an explicit list wins, otherwise the entity's own accounts. */
export const accountKeysSchema = z
    .array(z.string())
    .optional()
    .describe('The account keys to include, e.g. ["camt:artcode:Giro"]. Omit to use the entity’s own accounts.');

/** The business entity of a report. */
export const businessEntitySchema = z
    .string()
    .min(1)
    .optional()
    .describe('The entity (workspace), by its id in the manifest. Omit for the default business entity.');

/** The private entity of a report. */
export const privateEntitySchema = z
    .string()
    .min(1)
    .optional()
    .describe('The entity (workspace), by its id in the manifest. Omit for the default private entity.');

/** The entity a tax action works on: the named one, else the default of the kind. */
export function reportEntity(entityId: string | undefined, kind: 'privat' | 'business', path = getManifestPath()) {
    const manifest = loadManifest(path);
    const entity = entityId
        ? requireEntity(manifest, entityId)
        : defaultEntityFor(manifest, kind === 'privat' ? 'privat' : undefined);
    return resolveEntity(manifest, entity.id);
}

export type ReportEntity = ReturnType<typeof reportEntity>;

/** The ELSTER config of an entity, or a refusal that names it. */
export function elsterOf(entity: ReportEntity): ElsterConfig {
    if (entity.elster) return entity.elster;
    throw new Error(
        `Entität '${entity.id}' hat keine ELSTER-Config (elster-Abschnitt im steuererklaerung.json fehlt).`,
    );
}

/** The private income tax config of an entity, or a refusal that names it. */
export function estOf(entity: ReportEntity): EstConfig {
    if (entity.est) return entity.est;
    throw new Error(`Entität '${entity.id}' hat keine ESt-Config (est-Abschnitt im steuererklaerung.json fehlt).`);
}

/**
 * The accounts a tax action sums: the given ones, else the entity's own. An entity that names
 * accounts of which none is in the store is refused, because the answer would be a sum over nothing.
 * Only a private entity may have no accounts at all: its return can come from the config alone.
 */
export function accountsOf(entity: ReportEntity, explicit?: string[]): string[] {
    if (explicit?.length) return explicit;
    const keys = resolveEntityAccounts(
        entity,
        transactionsSummary().accounts.map((a) => a.accountKey),
    );
    const optional = entity.est !== undefined && entity.accounts.length === 0;
    if (keys.length === 0 && !optional) {
        throw new Error(
            `Entität '${entity.id}' hat keine Konten im Store (accounts: ${entity.accounts.join(', ') || '—'}). ` +
                'Erst Transaktionen importieren/synchronisieren oder accountKeys explizit setzen.',
        );
    }
    return keys;
}

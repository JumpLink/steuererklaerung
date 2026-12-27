/**
 * The setup assistant's questions — which pages a run shows and what it collects.
 *
 * Two modes share the same pages. The FIRST RUN still says where the files will land and asks for a
 * name; a NEW ENTITY added to an existing workspace skips that, starts at the choice between private
 * and business, and then asks only what fits the choice.
 *
 * What an answer becomes in the manifest, and the one write, are in `core/actions/entity-setup.ts`.
 */

import type { TaxModuleId } from '../config/index.ts';

export type EntitySetupMode = 'first-run' | 'new-entity';
export type EntitySetupKind = 'einzelunternehmen' | 'gbr' | 'privat';

/** The pages, in order. `welcome` and `entity` are first-run only; `kind` onward is the new-entity path. */
export type EntitySetupPage = 'welcome' | 'entity' | 'kind' | 'business' | 'private' | 'accounts' | 'dms' | 'finish';

/** What a run collected. `undefined` on an optional question means "later": nothing is written for it. */
export interface EntitySetupDraft {
    name: string;
    /** Unset = derived from the name; the app never asks for it. */
    id?: string;
    kind: EntitySetupKind;
    taxNumber: string;
    /** Business only. */
    kleinunternehmer?: boolean;
    /** Business only. `none` = the Finanzamt released it from Voranmeldungen (§18 Abs. 2 S. 3 UStG). */
    ustCadence?: 'month' | 'quarter' | 'none';
    /** Business only: a granted Dauerfristverlängerung (§§46–48 UStDV). */
    dauerfrist?: boolean;
    /** Private only. */
    veranlagung?: 'einzel' | 'splitting';
    /** Exact account keys to route to the new entity. */
    accounts: string[];
    dms: 'builtin' | 'paperless';
    paperlessUrl: string;
    /** Blank keeps the token of {@link EntitySetupDraft.dmsFrom}, if any. */
    paperlessToken: string;
    /** The entity whose Paperless setup was preselected; its token is reused when none is typed. */
    dmsFrom?: string;
    /** ISO country; unset = Germany (ADR 0001). */
    country?: string;
    /** The German tax features; unset = the country's own module. */
    taxModule?: TaxModuleId;
}

/** Whether a kind is a business (ELSTER section, USt questions) rather than a private household. */
export function isBusinessKind(kind: EntitySetupKind): boolean {
    return kind !== 'privat';
}

/**
 * The pages a run shows. The first-run path is unchanged; the new-entity path depends on the kind,
 * which is why the UI asks this again after the kind page.
 */
export function entitySetupPages(mode: EntitySetupMode, kind: EntitySetupKind): EntitySetupPage[] {
    if (mode === 'first-run') return ['welcome', 'entity', 'dms', 'finish'];
    return ['kind', isBusinessKind(kind) ? 'business' : 'private', 'accounts', 'dms', 'finish'];
}

/** The page after `current`, or null on the last one. */
export function nextEntitySetupPage(
    mode: EntitySetupMode,
    kind: EntitySetupKind,
    current: EntitySetupPage,
): EntitySetupPage | null {
    const pages = entitySetupPages(mode, kind);
    const i = pages.indexOf(current);
    return i >= 0 && i < pages.length - 1 ? pages[i + 1] : null;
}

/** A Paperless instance an entity already uses. */
export interface SharedPaperless {
    entityId: string;
    url: string;
}

/** A fresh draft. A workspace that already uses Paperless preselects it. */
export function newEntitySetupDraft(
    shared: SharedPaperless | null,
    kind: EntitySetupKind = 'einzelunternehmen',
): EntitySetupDraft {
    return {
        name: '',
        kind,
        taxNumber: '',
        accounts: [],
        dms: shared ? 'paperless' : 'builtin',
        paperlessUrl: shared?.url ?? '',
        paperlessToken: '',
        dmsFrom: shared?.entityId,
    };
}

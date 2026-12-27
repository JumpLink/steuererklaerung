/**
 * What the setup assistant collected (`core/lib/entity-setup.ts`) as an entity, and the one write.
 *
 * Every question maps onto a field the manifest already has — nothing here invents one:
 *
 *   · Steuernummer        → `elster.tax_number` (business) · `est.person.steuernummer` (private)
 *   · USt-VA-Zeitraum     → `elster.period` (`month` or `quarter`); "none" — released by the
 *                           Finanzamt, annual return only — is `elster.ust_va_befreit`
 *   · Dauerfrist          → `elster.ust_dauerfristverlaengerung`
 *   · Kleinunternehmer    → `invoicing.self.issuer.kleinunternehmer`, the only §19 flag there is
 *   · Zusammenveranlagung → `est.veranlagung` (`einzel` / `splitting`)
 *   · Bankkonten          → `accounts`, as exact account keys
 *   · Belege              → `dms`
 *
 * {@link applyEntitySetup} is the only function that writes — a run that is cancelled never reaches it,
 * so the disk stays as it was.
 */

import { entityIdAliases } from '@steuererklaerung/store';
import {
    DEFAULT_COUNTRY,
    defaultTaxModuleFor,
    getManifestPath,
    loadManifest,
    type Manifest,
    manifestExists,
    matchAccount,
    slugFromName,
} from '../config/index.ts';
import { type EntitySetupDraft, isBusinessKind, type SharedPaperless } from '../lib/entity-setup.ts';
import { addEntity, assertAccountsMovable, initWorkspace } from './entities.ts';

/**
 * The Paperless instance the workspace already uses, so a further entity starts with it preselected.
 * The first entity with a Paperless URL wins; the token never leaves this module.
 */
export function sharedPaperless(manifest: Manifest | null): SharedPaperless | null {
    for (const e of manifest?.entities ?? []) {
        if (e.dms?.type === 'paperless' && e.dms.paperless?.url) return { entityId: e.id, url: e.dms.paperless.url };
    }
    return null;
}

/**
 * A free id derived from the name. "Privat" in a workspace that already has `privat` becomes
 * `privat-2` instead of failing on the last page with a duplicate-id error the user cannot fix
 * (they never see the id).
 */
export function freeEntityId(name: string, manifest: Manifest | null): string {
    const taken = new Set<string>();
    for (const e of manifest?.entities ?? []) for (const a of entityIdAliases(e.id)) taken.add(a);
    const base = slugFromName(name);
    const free = (id: string) => !entityIdAliases(id).some((a) => taken.has(a));
    if (free(base)) return base;
    for (let n = 2; ; n++) if (free(`${base}-${n}`)) return `${base}-${n}`;
}

/** Which entity an account key is routed to today, or undefined. */
export function accountOwner(manifest: Manifest | null, key: string): { id: string; name: string } | undefined {
    const owner = manifest?.entities.find((e) => matchAccount(key, e.accounts));
    return owner ? { id: owner.id, name: owner.name } : undefined;
}

/**
 * The raw sections the draft adds to the entity. Only answered questions produce a key: "later" means
 * the entity looks exactly like one created without the question.
 */
export function entitySetupSections(
    draft: EntitySetupDraft,
    id: string,
    manifest: Manifest | null,
    year: number = new Date().getFullYear(),
): Record<string, unknown> {
    const sections: Record<string, unknown> = {};
    const taxNumber = draft.taxNumber.trim();

    // Only a choice that differs from the default is written, so the default run creates the same
    // entity it created before the switch existed.
    const country = draft.country ?? DEFAULT_COUNTRY;
    if (country !== DEFAULT_COUNTRY) sections.country = country;
    if (draft.taxModule && draft.taxModule !== defaultTaxModuleFor(country)) sections.taxModule = draft.taxModule;

    if (isBusinessKind(draft.kind)) {
        // Same shape `ensureElsterSection` creates, so a business entity from either path is alike.
        const period = draft.ustCadence === 'month' ? { year, month: 1 } : { year, quarter: 1 };
        sections.elster = {
            entity_id: id,
            period,
            ...(taxNumber ? { tax_number: taxNumber } : {}),
            // `period` must still name a quarter; the flag is what hides the Voranmeldungen.
            ...(draft.ustCadence === 'none' ? { ust_va_befreit: true } : {}),
            ...(draft.dauerfrist !== undefined ? { ust_dauerfristverlaengerung: draft.dauerfrist } : {}),
        };
        if (draft.kleinunternehmer !== undefined) {
            sections.invoicing = { self: { issuer: { kleinunternehmer: draft.kleinunternehmer } } };
        }
    } else if (taxNumber || draft.veranlagung) {
        sections.est = {
            entity_id: id,
            ...(draft.veranlagung ? { veranlagung: draft.veranlagung } : {}),
            person: { name: draft.name.trim(), ...(taxNumber ? { steuernummer: taxNumber } : {}) },
        };
    }

    if (draft.dms === 'paperless') {
        const paperless: Record<string, string> = {};
        const url = draft.paperlessUrl.trim();
        if (url) paperless.url = url;
        const from = draft.dmsFrom ? manifest?.entities.find((e) => e.id === draft.dmsFrom) : undefined;
        const token = draft.paperlessToken.trim() || from?.dms?.paperless?.token;
        if (token) paperless.token = token;
        sections.dms = { type: 'paperless', ...(Object.keys(paperless).length ? { paperless } : {}) };
    } else {
        sections.dms = { type: 'builtin' };
    }
    return sections;
}

/**
 * The one write: create the entity with everything the run collected, in a single validated manifest
 * write. Creates the manifest when there is none yet (the first run, or a CLI that created one while
 * the assistant was open — then the entity is added instead). Returns the new entity's id.
 */
export function applyEntitySetup(draft: EntitySetupDraft, path: string = getManifestPath()): string {
    const name = draft.name.trim();
    if (!name) throw new Error('Name fehlt.');
    const manifest = manifestExists(path) ? loadManifest(path) : null;
    const id = draft.id ?? freeEntityId(name, manifest);
    const accounts = [...new Set(draft.accounts)];
    const input = {
        id,
        name,
        kind: draft.kind,
        accounts,
        moveAccounts: true,
        sections: entitySetupSections(draft, id, manifest),
    };
    if (manifest) assertAccountsMovable(accounts, id, manifest);
    if (manifest) addEntity(input, path);
    else initWorkspace(input, path);
    return id;
}

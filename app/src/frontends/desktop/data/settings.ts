/**
 * Einstellungen data — the thin data-module seam the native Einstellungen view calls instead of the
 * core config writers directly. It binds each save/load to the ACTIVE entity's id, so the view stays
 * about widgets and never repeats the entity threading. Every read/write goes through the consolidated
 * steuererklaerung.json manifest (per-entity inline `elster`/`est`), synchronous.
 */

import { loadAppSettings, loadEntityDms, loadEntityInvoicing, manifestRevision } from '../../../core/config/index.ts';
import type {
    AppSettings,
    EntityDmsView,
    EntityInvoicingView,
    IssuerConfig,
    MailAccountConfig,
    MailTemplate,
} from '../../../core/config/index.ts';
import { resolveEntityEst, estJahr, type EstConfig, type EstJahr } from '../../../core/config/index.ts';
import { type ElsterBetrieb, type ElsterConfig } from '../../../core/config/index.ts';
import { readEntitySection as coreReadEntitySection } from '../../../core/config/accessors.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../entities.ts';
import { _, fmt } from '../i18n.ts';

export { MCP_GROUPS } from '../../../core/config/index.ts';
/**
 * The manifest's current on-disk state, for the Einstellungen staleness guard. The view fills its
 * widgets once and later writes whole blocks back from them, so it must be able to notice that the
 * CLI, the resident MCP server or a second window moved the file underneath it.
 */
export { manifestRevision };
export type {
    AppSettings,
    McpGroup,
    EntityDmsView,
    EntityInvoicingView,
    IssuerConfig,
} from '../../../core/config/index.ts';
export { estJahr };
export type { EstConfig, EstJahr, ElsterBetrieb, ElsterConfig };
export type {
    ElsterAnlagegut,
    ElsterPrivatanteil,
    ElsterSonderbetriebsausgabe,
    ElsterVorsteuerOhneZahlung,
} from '../../../core/config/index.ts';

// ── App settings (global — assistant + MCP), persisted to steuererklaerung.json ────────────────────────

/** Read the current settings (assistant + MCP) from the manifest, or defaults if absent. */
export function loadSettings(): AppSettings {
    return loadAppSettings();
}

/** Persist the settings into steuererklaerung.json (throws if no manifest exists). */
export async function saveSettings(settings: AppSettings): Promise<void> {
    await runAction('save_app_settings', { settings }, { origin: 'desktop' });
}

// ── Per-entity ELSTER config (business entities) ──────────────────────────────────────────────────

/** Load the active entity's inline ELSTER config (from the workspace model). */
export function loadElster(entity: AppEntity): ElsterConfig {
    if (!entity.elster) throw new Error(fmt(_('Entity “{id}” has no ELSTER config.'), { id: entity.id }));
    return entity.elster;
}

/** Persist the whole Betrieb (Stammdaten) block into the entity's ELSTER config. */
/** Persist the entity's Steuernummer — the field every filing is keyed by. */
export async function saveTaxNumber(entity: AppEntity, taxNumber: string): Promise<ElsterConfig> {
    return (await runAction(
        'save_elster_tax_number',
        { entityId: entity.id, taxNumber },
        { origin: 'desktop' },
    )) as ElsterConfig;
}

export async function saveBetrieb(entity: AppEntity, betrieb: ElsterBetrieb): Promise<ElsterConfig> {
    return (await runAction(
        'save_elster_betrieb',
        { entityId: entity.id, betrieb },
        { origin: 'desktop' },
    )) as ElsterConfig;
}

/** Persist the USt-Jahreserklärung parameters (Σ prepaid VAT) into the entity's ELSTER config. */
export async function saveUste(entity: AppEntity, uste: { prepaid_vat: number }): Promise<ElsterConfig> {
    return (await runAction('save_elster_uste', { entityId: entity.id, uste }, { origin: 'desktop' })) as ElsterConfig;
}

/** Persist a subset of the top-level filing flags into the entity's ELSTER config. */
export async function saveFlags(
    entity: AppEntity,
    flags: Partial<{
        test_mode: boolean;
        taxation_basis: 'ist' | 'soll';
        ust_dauerfristverlaengerung: boolean;
        ust_va_befreit: boolean;
        deadline_extension_months: number;
    }>,
): Promise<ElsterConfig> {
    return (await runAction(
        'save_elster_flags',
        { entityId: entity.id, flags },
        { origin: 'desktop' },
    )) as ElsterConfig;
}

/**
 * Read one entity's raw manifest section, as data.
 *
 * A caller that MERGES (append to a list) needs the current value before it writes. The core reads
 * it from the manifest file, so the merge sees what is on disk and not a possibly-stale snapshot.
 */
export function readEntitySection(entityId: string, section: 'elster' | 'est'): Record<string, unknown> {
    return coreReadEntitySection(entityId, section);
}

/**
 * Apply a JSON merge patch to the entity's raw ELSTER section.
 *
 * The desktop used to hand a CALLBACK to the core here (`mutateElsterConfig`). A command's input is
 * JSON, and a function is not JSON — so the write is expressed as data instead: `null` deletes a
 * key, an object merges deeply, everything else replaces. The core applies it inside the same
 * atomic manifest write, so a rejected patch leaves the file untouched.
 */
export async function mutateElster(entity: AppEntity, patch: Record<string, unknown>): Promise<ElsterConfig> {
    return (await runAction(
        'patch_entity_section',
        { entityId: entity.id, section: 'elster', patch },
        { origin: 'desktop' },
    )) as ElsterConfig;
}

// ── Per-entity private-ESt config (privat entity) ─────────────────────────────────────────────────

/** Load the active entity's inline private-ESt config (from the workspace model). */
export function loadEst(entity: AppEntity): EstConfig {
    if (!entity.est) throw new Error(fmt(_('Entity “{id}” has no ESt config.'), { id: entity.id }));
    return entity.est;
}

/** Re-read the entity's ESt config FRESH from the manifest — to refresh the UI's stale `entity.est`
 *  after an intake write (approve-to-apply), so the ESt views reflect it without a restart. */
export function reloadEst(entity: AppEntity): EstConfig | undefined {
    return resolveEntityEst(entity.id);
}

/** Persist a shallow patch to the ESt `person` block into the entity's ESt config. */
export async function saveEstPerson(entity: AppEntity, patch: Partial<EstConfig['person']>): Promise<EstConfig> {
    return (await runAction('save_est_person', { entityId: entity.id, patch }, { origin: 'desktop' })) as EstConfig;
}

/** Insert/merge one year's Lohnsteuerbescheinigung row into the entity's ESt config. */
export async function saveEstJahr(entity: AppEntity, jahr: number, patch: Partial<EstJahr>): Promise<EstConfig> {
    return (await runAction('save_est_jahr', { entityId: entity.id, jahr, patch }, { origin: 'desktop' })) as EstConfig;
}

/**
 * Apply a JSON merge patch to the entity's raw ESt section.
 *
 * The data-shaped twin of {@link mutateElster} — see there for why a patch and not a callback.
 */
export async function mutateEst(entity: AppEntity, patch: Record<string, unknown>): Promise<EstConfig> {
    return (await runAction(
        'patch_entity_section',
        { entityId: entity.id, section: 'est', patch },
        { origin: 'desktop' },
    )) as EstConfig;
}

// ── Per-entity infra: document management + invoicing (every entity) ──────────────────────────────

/** Read one entity's DMS config (token replaced by a `hasToken` flag). */
export function loadDms(entity: AppEntity): EntityDmsView {
    return loadEntityDms(entity.id);
}

/** Persist one entity's DMS config (token write-only — blank keeps the stored one). */
export async function saveDms(
    entity: AppEntity,
    update: { type: 'builtin' | 'paperless'; paperlessUrl?: string; paperlessToken?: string },
): Promise<void> {
    await runAction('save_entity_dms', { entityId: entity.id, update }, { origin: 'desktop' });
}

/** Read one entity's outgoing-invoicing config. */
export function loadInvoicing(entity: AppEntity): EntityInvoicingView {
    return loadEntityInvoicing(entity.id);
}

/** Persist (or, with null, remove) the entity's mail account; the password lives in the keyring. */
export async function saveMailAccount(entity: AppEntity, mail: MailAccountConfig | null): Promise<void> {
    await runAction(
        'save_entity_invoicing',
        { entityId: entity.id, update: { type: loadEntityInvoicing(entity.id).type, mail } },
        { origin: 'desktop' },
    );
}

/** Persist one entity's outgoing-invoicing config (merge-preserving the §14 issuer/prefix it omits). */
export async function saveInvoicing(
    entity: AppEntity,
    update: {
        type: 'qonto' | 'self';
        iban?: string;
        paymentTermsDays?: number;
        defaultHeader?: string;
        defaultClosing?: string;
        defaultHeaderSie?: string;
        defaultClosingSie?: string;
        selfNumberPrefix?: string;
        selfIssuer?: IssuerConfig;
        mailTemplates?: MailTemplate[];
        defaultMailTemplate?: string;
    },
): Promise<void> {
    await runAction('save_entity_invoicing', { entityId: entity.id, update }, { origin: 'desktop' });
}

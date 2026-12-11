/**
 * The catalog's ELSTER XML reads (ADR 0006 step 2d, slice 2).
 *
 * The CLI builds the six filing forms twice: once as a FILE (`generate-xml` writes it to disk) and
 * once as a STRING for ERiC (`validate-eric` builds it in memory and hands it to the library).
 * The string side is what an agent needs — the file side is what a person needs to upload.
 *
 * So this module holds BOTH, as reads:
 *
 *   - `generate_*_xml` — the XML of the form, as a string. The CLI's `generate-xml` writes the very
 *     same string to a file; the difference is only where it goes.
 *   - `validate_*_eric` — the ERiC verdict on the form. ERiC is a LOCAL library: it loads a
 *     shared object from disk, checks the XML against the schema and its plausibility rules, and
 *     returns. It asks no server and needs no PIN — so it is a read, not a write.
 *
 * ## Why the answer is a string and not a path
 *
 * A path would make the agent depend on a file it cannot see, and it would turn a read into a
 * write (the file would have to be created first). The XML itself is the data.
 *
 * ## The ERiC answers when the library is missing
 *
 * ERiC is a commercial library that is not installed everywhere. `validate_*_eric` therefore
 * answers with a clear message — "the library is not installed, here is what to do" — instead of
 * throwing an unhandled error. The answer says whether the check ran at all, so a caller can tell
 * "the form is wrong" from "the checker was not there".
 *
 * ## The network flag
 *
 * The XML builds reach the network: the USt-VA aggregates its invoices from Paperless, and the
 * annual forms ask the store. So `network: true` for every form but the ESt, which reads the
 * store only.
 */

import { z } from 'zod';

import { feststellungReport } from '../../actions/elster/feststellung.ts';
import { euerReportByTransactions } from '../../actions/elster/euer.ts';
import { estReport } from '../../actions/elster/est.ts';
import { gewstReport } from '../../actions/elster/gewst.ts';
import { usteReport } from '../../actions/elster/uste.ts';
import { aggregateUstvaDerPeriode } from '../../actions/elster/ustva.ts';
import { applyEricHome } from '../../actions/elster/eric-status.ts';
import { defaultEntityFor, resolveEntityAccounts } from '../../config/entities.ts';
import { loadManifest } from '../../config/manifest.ts';
import { resolveEntity } from '../../config/accessors.ts';
import { loadPaperlessConfig } from '../../config/index.ts';
import { transactionsSummary } from '../../actions/transactions.ts';
import type { ElsterConfig } from '../../config/schema/elster.ts';
import type { EstConfig } from '../../config/schema/est.ts';
import {
    buildEuerEds,
    buildFeststellungEds,
    buildGewstEds,
    buildUsteEds,
    buildUstvaEds,
    euerDatenartVersion,
    estDatenartVersion,
    feststellungDatenartVersion,
    gewstDatenartVersion,
    usteDatenartVersion,
} from '../../elster/index.ts';
import { buildEstEds } from '../../elster/est-xml.ts';
import { defineCatalogAction } from './group.ts';

/** The year a filing is about. */
const yearSchema = z.number().int().min(1990).max(2100).describe('The year the filing is about, e.g. 2025.');

/** The entity the filing belongs to. */
const entitySchema = z
    .string()
    .optional()
    .describe('The manifest entity, e.g. "gbr" or "privat". Omit for the default entity.');

/** The account scope of the filing. */
const accountKeysSchema = z
    .array(z.string())
    .optional()
    .describe('The store account keys to include. Omit to use the entity’s own accounts.');

/** The input every XML build shares: the entity, the year and the account scope. */
const xmlBuildInput = z.object({
    entityId: entitySchema,
    year: yearSchema,
    accountKeys: accountKeysSchema,
});

/**
 * The ELSTER config of an entity, with the year folded into the period.
 *
 * The CLI's `parseElsterArgs` does the same: `--year` overrides the config's period AND the
 * schema version, because the namespace `ustva/v<year>` and the ERiC datenartVersion must agree
 * with the `<Jahr>` in the XML. A build that forgot that would produce XML ERiC rejects.
 */
function elsterConfigFor(entityId: string | undefined, year: number): ElsterConfig {
    const manifest = loadManifest();
    const entity = entityId ? manifest.entities.find((e) => e.id === entityId) : defaultEntityFor(manifest);
    if (!entity) throw new Error(`Unknown entity "${entityId}" in the manifest.`);
    const resolved = resolveEntity(manifest, entity.id);
    if (!resolved.elster) {
        throw new Error(`Entity "${entity.id}" has no ELSTER config (the elster section is missing).`);
    }
    return {
        ...resolved.elster,
        schema_version: year,
        period: {
            year,
            quarter: resolved.elster.period.quarter,
            month: resolved.elster.period.month,
        },
    };
}

/**
 * The account scope of a filing: the given keys, else the entity's own accounts.
 *
 * The CLI's `accountKeysFrom` does the same — an explicit `--account-key` wins, else the entity's
 * accounts, resolved against the real store keys.
 */
function accountScopeFor(entityId: string | undefined, accountKeys: string[] | undefined): string[] | undefined {
    if (accountKeys?.length) return accountKeys;
    const manifest = loadManifest();
    const entity = entityId ? manifest.entities.find((e) => e.id === entityId) : defaultEntityFor(manifest);
    if (!entity) return undefined;
    const storeKeys = transactionsSummary().accounts.map((a) => a.accountKey);
    const resolved = resolveEntityAccounts(entity, storeKeys);
    if (resolved.length === 0) {
        throw new Error(
            `Entity "${entity.id}" has no accounts in the store (accounts: ${entity.accounts.join(', ') || '—'}). ` +
                'Import the transactions first, or give the account keys explicitly.',
        );
    }
    return resolved;
}

/**
 * The ERiC verdict on an XML, or a clear answer that the library is not there.
 *
 * The shape is always the same, so a caller can branch on `available`:
 *
 *   - `available: false` — ERiC is not installed; the form was NOT checked.
 *   - `available: true` — ERiC ran; `valid` says whether the form passed.
 */
async function validateWithEric(
    xml: string,
    datenartVersion: string,
): Promise<{
    available: boolean;
    valid: boolean;
    datenartVersion: string;
    hinweise: string;
    fehler: string;
    message?: string;
}> {
    const { isEricAvailable, validateXml, ERIC_NOT_FOUND_MESSAGE, shutdownEric } =
        await import('@steuererklaerung/eric');
    // Revive `config.eric_home` BEFORE probing availability so a non-default ERiC install is found.
    try {
        const elster = elsterConfigFor(undefined, new Date().getFullYear());
        applyEricHome(elster);
    } catch {
        /* no ELSTER config in scope — rely on ERIC_HOME env / the default runtime path */
    }
    if (!isEricAvailable()) {
        return {
            available: false,
            valid: false,
            datenartVersion,
            hinweise: '',
            fehler: '',
            message: ERIC_NOT_FOUND_MESSAGE,
        };
    }
    // ERiC requires UTF-8 without BOM — normalise the encoding declaration.
    const normalised = xml.replace(/encoding="[^"]*"/, 'encoding="UTF-8"');
    try {
        const validation = validateXml(normalised, datenartVersion);
        return {
            available: true,
            valid: validation.valid,
            datenartVersion,
            hinweise: validation.hinweise ?? '',
            fehler: validation.fehler ?? '',
        };
    } finally {
        shutdownEric();
    }
}

/**
 * The ELSTER XML reads, by name.
 *
 * They are NOT registered here — the catalog's `index.ts` defines them, so the catalog stays the
 * one list. This module only holds the actions' bodies.
 */
export const ELSTER_XML_READ_ACTIONS = {
    // ── The XML builds ──────────────────────────────────────────────────────────────────────

    /**
     * The USt-VA (Umsatzsteuer-Voranmeldung) as ELSTER XML. The CLI's `elster ustva generate-xml`
     * builds the very same string and writes it to a file.
     */
    generate_ustva_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_ustva_xml',
        description:
            'Build the USt-VA (Umsatzsteuer-Voranmeldung) as ELSTER-conformant XML and answer with the XML. Read-only: nothing is written to disk and nothing is journaled — the CLI’s “generate-xml” writes the same string to a file. Returns the XML as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entitySchema,
            year: yearSchema,
            quarter: z.number().int().min(1).max(4).optional().describe('The quarter, 1–4.'),
            month: z.number().int().min(1).max(12).optional().describe('The month, 1–12.'),
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            const withPeriod: ElsterConfig = {
                ...config,
                period: {
                    year: input.year,
                    quarter: input.quarter ?? config.period.quarter,
                    month: input.month ?? (input.quarter == null ? config.period.month : undefined),
                },
            };
            const result = await aggregateUstvaDerPeriode(withPeriod);
            return { xml: buildUstvaEds(result.aggregate, withPeriod) };
        },
    }),

    /**
     * The Anlage EÜR as ELSTER XML. The CLI's `elster euer generate-xml` builds the very same
     * string and writes it to a file.
     */
    generate_euer_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_euer_xml',
        description:
            'Build the Anlage EÜR (Einnahmen-Überschuss-Rechnung) as ELSTER-conformant XML and answer with the XML. Read-only: nothing is written to disk and nothing is journaled. Returns the XML as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const agg = await euerReportByTransactions(loadPaperlessConfig(), input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
                elster: config,
            });
            return { xml: buildEuerEds(agg, config, config.betrieb) };
        },
    }),

    /**
     * The USt-Jahreserklärung as ELSTER XML. The CLI's `elster uste generate-xml` builds the very
     * same string and writes it to a file.
     */
    generate_uste_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_uste_xml',
        description:
            'Build the USt-Jahreserklärung as ELSTER-conformant XML and answer with the XML. Read-only: nothing is written to disk and nothing is journaled. Returns the XML as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const agg = await usteReport(loadPaperlessConfig(), config, input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
            });
            return { xml: buildUsteEds(agg, config, config.betrieb) };
        },
    }),

    /**
     * The Gewerbesteuererklärung as ELSTER XML. The CLI's `elster gewst generate-xml` builds the
     * very same string and writes it to a file.
     */
    generate_gewst_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_gewst_xml',
        description:
            'Build the Gewerbesteuererklärung as ELSTER-conformant XML and answer with the XML. Read-only: nothing is written to disk and nothing is journaled. Returns the XML as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const report = await gewstReport(loadPaperlessConfig(), config, input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
            });
            return { xml: buildGewstEds(report.result, config, config.betrieb, input.year) };
        },
    }),

    /**
     * The Feststellungserklärung as ELSTER XML. The CLI's `elster feststellung generate-xml`
     * builds the very same string and writes it to a file.
     */
    generate_feststellung_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_feststellung_xml',
        description:
            'Build the Feststellungserklärung as ELSTER-conformant XML and answer with the XML. Read-only: nothing is written to disk and nothing is journaled. Returns the XML as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const report = await feststellungReport(loadPaperlessConfig(), config, input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
            });
            return { xml: buildFeststellungEds(report.result, config, config.betrieb) };
        },
    }),

    /**
     * The Einkommensteuererklärung (E10) as ELSTER XML. The CLI's `elster est generate-xml`
     * builds the very same string and writes it to a file.
     */
    generate_est_xml: defineCatalogAction({
        group: 'filing',
        name: 'generate_est_xml',
        description:
            'Build the Einkommensteuererklärung (E10) as ELSTER-conformant XML and answer with the XML. Read-only: nothing is written to disk and nothing is journaled. Returns the XML as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entitySchema,
            year: yearSchema,
            accountKeys: accountKeysSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const config = estConfigFor(input.entityId);
            const report = estReport(config, input.year, {
                accountKeys: input.accountKeys,
                detail: true,
            });
            return { xml: buildEstEds(config, report.inputs, report.aggregate) };
        },
    }),

    // ── The ERiC validations ─────────────────────────────────────────────────────────────────

    /**
     * The ERiC verdict on the USt-VA. ERiC is a local library — no network, no PIN.
     */
    validate_ustva_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_ustva_eric',
        description:
            'Check the USt-VA with the local ERiC library (schema and plausibility checks) and answer with the verdict. Read-only: ERiC is a local library, asks no server and needs no PIN; nothing is written and nothing is journaled. When ERiC is not installed the answer says so instead of failing. Returns the verdict as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entitySchema,
            year: yearSchema,
            quarter: z.number().int().min(1).max(4).optional().describe('The quarter, 1–4.'),
            month: z.number().int().min(1).max(12).optional().describe('The month, 1–12.'),
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            const withPeriod: ElsterConfig = {
                ...config,
                period: {
                    year: input.year,
                    quarter: input.quarter ?? config.period.quarter,
                    month: input.month ?? (input.quarter == null ? config.period.month : undefined),
                },
            };
            const result = await aggregateUstvaDerPeriode(withPeriod);
            const xml = buildUstvaEds(result.aggregate, withPeriod);
            // The datenartVersion follows the XML's namespace, like the CLI's `validate-eric`.
            const nsMatch = xml.match(/ustva\/v(\d+)/);
            return validateWithEric(xml, nsMatch ? `UStVA_${nsMatch[1]}` : `UStVA_${withPeriod.schema_version}`);
        },
    }),

    /**
     * The ERiC verdict on the Anlage EÜR. ERiC is a local library — no network, no PIN.
     */
    validate_euer_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_euer_eric',
        description:
            'Check the Anlage EÜR with the local ERiC library (schema and plausibility checks) and answer with the verdict. Read-only: ERiC is a local library, asks no server and needs no PIN; nothing is written and nothing is journaled. When ERiC is not installed the answer says so instead of failing. Returns the verdict as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const agg = await euerReportByTransactions(loadPaperlessConfig(), input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
                elster: config,
            });
            return validateWithEric(buildEuerEds(agg, config, config.betrieb), euerDatenartVersion(input.year));
        },
    }),

    /**
     * The ERiC verdict on the USt-Jahreserklärung. ERiC is a local library — no network, no PIN.
     */
    validate_uste_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_uste_eric',
        description:
            'Check the USt-Jahreserklärung with the local ERiC library (schema and plausibility checks) and answer with the verdict. Read-only: ERiC is a local library, asks no server and needs no PIN; nothing is written and nothing is journaled. When ERiC is not installed the answer says so instead of failing. Returns the verdict as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const agg = await usteReport(loadPaperlessConfig(), config, input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
            });
            return validateWithEric(buildUsteEds(agg, config, config.betrieb), usteDatenartVersion(input.year));
        },
    }),

    /**
     * The ERiC verdict on the Gewerbesteuererklärung. ERiC is a local library — no network, no PIN.
     */
    validate_gewst_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_gewst_eric',
        description:
            'Check the Gewerbesteuererklärung with the local ERiC library (schema and plausibility checks) and answer with the verdict. Read-only: ERiC is a local library, asks no server and needs no PIN; nothing is written and nothing is journaled. When ERiC is not installed the answer says so instead of failing. Returns the verdict as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const report = await gewstReport(loadPaperlessConfig(), config, input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
            });
            const xml = buildGewstEds(report.result, config, config.betrieb, input.year);
            return validateWithEric(xml, gewstDatenartVersion(input.year));
        },
    }),

    /**
     * The ERiC verdict on the Feststellungserklärung. ERiC is a local library — no network, no PIN.
     */
    validate_feststellung_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_feststellung_eric',
        description:
            'Check the Feststellungserklärung with the local ERiC library (schema and plausibility checks) and answer with the verdict. Read-only: ERiC is a local library, asks no server and needs no PIN; nothing is written and nothing is journaled. When ERiC is not installed the answer says so instead of failing. Returns the verdict as data.',
        schemaVersion: 1,
        input: xmlBuildInput,
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = elsterConfigFor(input.entityId, input.year);
            if (!config.betrieb) {
                throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
            }
            const report = await feststellungReport(loadPaperlessConfig(), config, input.year, {
                accountKeys: accountScopeFor(input.entityId, input.accountKeys),
            });
            const xml = buildFeststellungEds(report.result, config, config.betrieb);
            return validateWithEric(xml, feststellungDatenartVersion(input.year));
        },
    }),

    /**
     * The ERiC verdict on the Einkommensteuererklärung (E10). ERiC is a local library — no
     * network, no PIN.
     */
    validate_est_eric: defineCatalogAction({
        group: 'filing',
        name: 'validate_est_eric',
        description:
            'Check the Einkommensteuererklärung (E10) with the local ERiC library (schema and plausibility checks) and answer with the verdict. Read-only: ERiC is a local library, asks no server and needs no PIN; nothing is written and nothing is journaled. When ERiC is not installed the answer says so instead of failing. Returns the verdict as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entitySchema,
            year: yearSchema,
            accountKeys: accountKeysSchema,
        }),
        effects: 'read',
        network: false,
        run: async (input) => {
            const config = estConfigFor(input.entityId);
            const report = estReport(config, input.year, {
                accountKeys: input.accountKeys,
                detail: true,
            });
            const xml = buildEstEds(config, report.inputs, report.aggregate);
            return validateWithEric(xml, estDatenartVersion(input.year));
        },
    }),
} as const;

/**
 * The private-ESt config of an entity (`privat` by default).
 *
 * The CLI's `parseEstArgs` does the same — an explicit `--entity` wins, else the default `privat`
 * entity — and fails loudly when the entity has no `est` section.
 */
function estConfigFor(entityId: string | undefined): EstConfig {
    const manifest = loadManifest();
    const entity = entityId ? manifest.entities.find((e) => e.id === entityId) : defaultEntityFor(manifest, 'privat');
    if (!entity) throw new Error(`Unknown entity "${entityId}" in the manifest.`);
    const resolved = resolveEntity(manifest, entity.id);
    if (!resolved.est) {
        throw new Error(`Entity "${entity.id}" has no ESt config (the est section is missing).`);
    }
    return resolved.est;
}

/** The ELSTER XML read actions as a list, for the catalog's `define` calls. */
export function listElsterXmlReadActions() {
    return Object.values(ELSTER_XML_READ_ACTIONS);
}

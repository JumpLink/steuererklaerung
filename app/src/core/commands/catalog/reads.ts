/**
 * The catalog's READ actions (ADR 0006 step 2b).
 *
 * The catalog held only writes until now. A read is not a write with a different label: it changes
 * NOTHING, so it is not a command. It gets no id, no journal row and no serialization — the
 * command layer validates the input against the schema and runs the action, and that is all.
 *
 * ## Why a read is not journaled
 *
 * The journal answers "what changed". A read changed nothing, so a journal row for it would say
 * nothing — and it would grow the ledger by one row per question an agent asked. The row would
 * also have to be replayable, and replaying "read the tax report for 2025" a month later would
 * answer a question about a month ago. So a read is simply not a command: {@link runAction}
 * short-circuits before the envelope is built, and {@link executeCommand} refuses to journal one
 * even if it is reached by another way.
 *
 * ## The scope caveat
 *
 * A read that runs INSIDE a local write sees that write's uncommitted data, because the write's
 * transaction is still open. A read is not a snapshot of the world before the write; it is the
 * state at the moment it runs.
 *
 * ## The report actions
 *
 * The reports are the reads an agent needs most: what did the bookkeeping say about this year,
 * and is the filing ready? Every report action here wraps the SAME core function the CLI calls —
 * `estReport`, `aggregateUstvaDerPeriode`, `euerReportByTransactions`, … — so the CLI and the
 * agent never disagree about a figure.
 *
 * The CLI resolves its config from the command line (`--entity`, `--year`, `--account-key`); a
 * catalog action takes the same things as NAMED fields instead. The resolution itself — which
 * entity, which period, which accounts — happens in the core, so both frontends derive it from
 * the same manifest.
 */

import { z } from 'zod';

import { aufgabebilanzReport } from '../../actions/elster/aufgabebilanz.ts';
import { estReport } from '../../actions/elster/est.ts';
import { euerReportByTransactions } from '../../actions/elster/euer.ts';
import { feststellungReport } from '../../actions/elster/feststellung.ts';
import { gewstReport } from '../../actions/elster/gewst.ts';
import { usteReport } from '../../actions/elster/uste.ts';
import { aggregateUstvaDerPeriode } from '../../actions/elster/ustva.ts';
import { buildReportJson } from '../../actions/elster/report.ts';
import { loadManifest } from '../../config/manifest.ts';
import { resolveEntity } from '../../config/accessors.ts';
import { defaultEntityFor, requireEntity, resolveEntityAccounts } from '../../config/entities.ts';
import { loadPaperlessConfig } from '../../config/accessors.ts';
import { getManifestPath } from '../../config/index.ts';
import { transactionsSummary } from '../../actions/transactions.ts';
import { defineCatalogAction } from './group.ts';
import type { ElsterConfig } from '../../config/schema/elster.ts';
import type { EstConfig } from '../../config/schema/est.ts';

/** The manifest path, so a test can point the read at a fixture. */
const manifestPathSchema = z
    .string()
    .optional()
    .describe('Path to the manifest (steuererklaerung.json). Defaults to the app’s own manifest path.');

/**
 * The account scope of a report: an explicit list wins; otherwise the named entity's accounts
 * against the store's real account keys.
 *
 * The same rule the CLI applies (`accountKeysFrom`): never a blanket sum over every `camt:`
 * account, because with a multi-entity manifest that would silently compute a different entity.
 */
const accountKeysSchema = z
    .array(z.string())
    .optional()
    .describe('The account keys to include, e.g. ["camt:artcode:Giro"]. Omit to use the named entity’s own accounts.');

/** The year a report is about. */
const yearSchema = z.number().int().min(1990).max(2100).describe('The tax year the report is about, e.g. 2025.');

/**
 * The entity a report is about: an explicit id, else the default entity of the given kind.
 *
 * `kind` biases the default: `privat` for the private income-tax report, the business entity for
 * the VAT reports.
 */
function resolveReportEntity(entityId: string | undefined, kind: 'privat' | 'business', path?: string) {
    const manifest = loadManifest(path ?? getManifestPath());
    const entity = entityId
        ? requireEntity(manifest, entityId)
        : defaultEntityFor(manifest, kind === 'privat' ? 'privat' : undefined);
    return { manifest, entity: resolveEntity(manifest, entity.id) };
}

/**
 * The account scope for a report: the explicit keys, else the entity's own accounts expanded
 * against the store's real keys.
 *
 * Returns `undefined` when neither is given — the report's core function then derives the scope
 * from the ELSTER config's entity, which is the same default the CLI uses.
 */
function reportAccountKeys(
    explicit: string[] | undefined,
    entityId: string | undefined,
    path?: string,
): string[] | undefined {
    if (explicit?.length) return explicit;
    if (!entityId) return undefined;
    const manifest = loadManifest(path ?? getManifestPath());
    const entity = requireEntity(manifest, entityId);
    const keys = resolveEntityAccounts(
        entity,
        transactionsSummary().accounts.map((a) => a.accountKey),
    );
    if (keys.length === 0) {
        throw new Error(
            `Entität '${entityId}' hat keine Konten im Store (accounts: ${entity.accounts.join(', ') || '—'}). ` +
                'Erst Transaktionen importieren/synchronisieren oder accountKeys explizit setzen.',
        );
    }
    return keys;
}

/** The ELSTER config of the report's entity — fail-loud when the entity has none. */
function reportElsterConfig(entityId: string | undefined, path?: string): ElsterConfig {
    const { entity } = resolveReportEntity(entityId, 'business', path);
    if (!entity.elster) {
        throw new Error(
            `Entität '${entity.id}' hat keine ELSTER-Config (elster-Abschnitt im steuererklaerung.json fehlt).`,
        );
    }
    return entity.elster;
}

/** The private-ESt config of the report's entity — fail-loud when the entity has none. */
function reportEstConfig(entityId: string | undefined, path?: string): EstConfig {
    const { entity } = resolveReportEntity(entityId, 'privat', path);
    if (!entity.est) {
        throw new Error(`Entität '${entity.id}' hat keine ESt-Config (est-Abschnitt im steuererklaerung.json fehlt).`);
    }
    return entity.est;
}

/**
 * The period of a VAT-style report: the config's own period, with the overrides folded in.
 *
 * `schema_version` MUST track the filing year: it drives the `ustva/v<year>` namespace and the
 * derived ERiC data-art version. Overriding the year without it would leave the namespace at the
 * config's default while the year said otherwise — the same rule the CLI applies.
 */
function withPeriod(
    config: ElsterConfig,
    overrides: { year?: number; quarter?: number; month?: number },
): ElsterConfig {
    if (overrides.year == null && overrides.quarter == null && overrides.month == null) return config;
    return {
        ...config,
        schema_version: overrides.year ?? config.schema_version,
        period: {
            year: overrides.year ?? config.period.year,
            quarter: overrides.quarter ?? (overrides.month == null ? config.period.quarter : undefined),
            month: overrides.month ?? (overrides.quarter == null ? config.period.month : undefined),
        },
    };
}

/**
 * The read actions of the catalog, by name.
 *
 * They are NOT registered here — the catalog's `index.ts` defines them, so the catalog stays the
 * one list. This module only holds the actions' bodies, which keeps `index.ts` readable.
 */
export const READ_ACTIONS = {
    /**
     * The private income-tax estimate of a year: the waterfall, the tax themes and the likely
     * refund. The CLI's `elster est report` calls the same `estReport`.
     */
    est_report: defineCatalogAction({
        group: 'elster',
        name: 'est_report',
        description:
            'Read the private income-tax estimate (ESt) for one tax year: the income waterfall, the tax themes and the likely refund, computed from the entity’s ESt config and its transactions. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on, e.g. "privat". Omit for the default private entity.'),
            accountKeys: accountKeysSchema,
            detail: z
                .boolean()
                .optional()
                .describe(
                    'Include the per-transaction detail of the deductible positions (Werbungskosten, §35a, Spenden).',
                ),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const config = reportEstConfig(input.entityId, input.path);
            return estReport(config, input.year, {
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
                detail: input.detail ?? false,
            });
        },
    }),

    /**
     * The VAT return of a period: the outgoing and the incoming invoices, the amounts and the
     * validation of the required details. The CLI's `elster ustva report --json` calls the same
     * `aggregateUstvaDerPeriode` and the same `buildReportJson`.
     */
    ustva_report: defineCatalogAction({
        group: 'elster',
        name: 'ustva_report',
        description:
            'Read the VAT return (USt-VA) of one period: the outgoing and the incoming invoices, the amounts, and the validation of the details the tax office requires. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on. Omit for the default business entity.'),
            year: z.number().int().min(1990).max(2100).optional().describe('Override the period year, e.g. 2025.'),
            quarter: z.number().int().min(1).max(4).optional().describe('Override the period quarter (1–4).'),
            month: z.number().int().min(1).max(12).optional().describe('Override the period month (1–12).'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const config = withPeriod(reportElsterConfig(input.entityId, input.path), {
                year: input.year,
                quarter: input.quarter,
                month: input.month,
            });
            const result = await aggregateUstvaDerPeriode(config);
            return buildReportJson(result);
        },
    }),

    /**
     * The cash-basis year aggregate of the bookkeeping (EÜR) — the profit-and-loss the tax office
     * asks for. The CLI's `elster euer report` calls the same `euerReportByTransactions`.
     */
    euer_report: defineCatalogAction({
        group: 'elster',
        name: 'euer_report',
        description:
            'Read the cash-basis year aggregate (EÜR) of the bookkeeping for one tax year: the income and the expenses by category, and the cross-check against the receipts. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on. Omit for the default business entity.'),
            accountKeys: accountKeysSchema,
            detail: z.boolean().optional().describe('Include the per-transaction rows of the aggregate.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const elster = (() => {
                try {
                    return reportElsterConfig(input.entityId, input.path);
                } catch {
                    // The report works without an ELSTER config — then it has no year-end
                    // adjustments (AfA / Privatanteile). The CLI does the same.
                    return undefined;
                }
            })();
            return euerReportByTransactions(loadPaperlessConfig(), input.year, {
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
                detail: input.detail ?? false,
                elster,
            });
        },
    }),

    /**
     * The annual VAT return (USt-Jahreserklärung): the year’s summary and the closing balance
     * against the filed quarterly returns. The CLI's `elster uste report` calls the same
     * `usteReport`.
     */
    uste_report: defineCatalogAction({
        group: 'elster',
        name: 'uste_report',
        description:
            'Read the annual VAT return (USt-Jahreserklärung) for one tax year: the year’s VAT summary and the closing balance against the filed quarterly returns. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on. Omit for the default business entity.'),
            accountKeys: accountKeysSchema,
            path: manifestPathSchema,
        }),
        effects: 'read',
        requiresCapability: 'vatReturn',
        network: true,
        run: async (input) => {
            const elster = reportElsterConfig(input.entityId, input.path);
            return usteReport(loadPaperlessConfig(), elster, input.year, {
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
            });
        },
    }),

    /**
     * The trade-tax assessment (GewSt): the taxable profit and the measure. The CLI's
     * `elster gewst report` calls the same `gewstReport`.
     */
    gewst_report: defineCatalogAction({
        group: 'elster',
        name: 'gewst_report',
        description:
            'Read the trade-tax assessment (Gewerbesteuer) for one tax year: the taxable profit derived from the bookkeeping profit and the measure of the tax. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on. Omit for the default business entity.'),
            accountKeys: accountKeysSchema,
            path: manifestPathSchema,
        }),
        effects: 'read',
        requiresCapability: 'tradeTax',
        network: true,
        run: async (input) => {
            const elster = reportElsterConfig(input.entityId, input.path);
            return gewstReport(loadPaperlessConfig(), elster, input.year, {
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
            });
        },
    }),

    /**
     * The determination sheet of a partnership (Gesonderte und einheitliche Feststellung): the
     * distribution of the profit and the EÜR figures. The CLI's `elster feststellung report`
     * calls the same `feststellungReport`.
     */
    feststellung_report: defineCatalogAction({
        group: 'elster',
        name: 'feststellung_report',
        description:
            'Read the determination sheet (Gesonderte und einheitliche Feststellung) for one tax year: the distribution of the profit among the partners and the EÜR figures the tax office asks for. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on. Omit for the default business entity.'),
            accountKeys: accountKeysSchema,
            path: manifestPathSchema,
        }),
        effects: 'read',
        requiresCapability: 'taxFiling',
        network: true,
        run: async (input) => {
            const elster = reportElsterConfig(input.entityId, input.path);
            return feststellungReport(loadPaperlessConfig(), elster, input.year, {
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
            });
        },
    }),

    /**
     * The final accounts of a business that is being wound up (Aufgabebilanz). The CLI's
     * `elster aufgabebilanz report` calls the same `aufgabebilanzReport`.
     */
    aufgabebilanz_report: defineCatalogAction({
        group: 'elster',
        name: 'aufgabebilanz_report',
        description:
            'Read the final accounts of a business that is being wound up (Aufgabebilanz) for one tax year: the closing balance sheet, the transitional profit and the reconciliation to the running profit of the EÜR. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to report on. Omit for the default business entity.'),
            accountKeys: accountKeysSchema,
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const elster = reportElsterConfig(input.entityId, input.path);
            return aufgabebilanzReport(loadPaperlessConfig(), elster, input.year, {
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
            });
        },
    }),
} as const;

/** The read actions as a list, for the catalog's `define` calls. */
export function listReadActions() {
    return Object.values(READ_ACTIONS);
}

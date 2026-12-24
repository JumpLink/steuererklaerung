/**
 * The catalog actions of the ELSTER group (issue #304, step 2c, PR 6).
 *
 * ## Why this module exists
 *
 * The MCP tools of the ELSTER group (hand-written until step 2c, PR 6) answered 23
 * questions about the books. Each of them resolved the entity, built the presenter session and
 * called a presenter — a decision a tool made for itself, so the CLI and the desktop could not ask
 * the same question.
 *
 * So the actions live HERE, in the core, and the server exposes them as tools. The action is the
 * ONE description of what the call does: its name, its input, its description and its guards. The
 * tool is generated from it, so a tool cannot drift away from the action it stands for.
 *
 * ## Reuse before adding
 *
 * Most of the 23 tools were already covered by an action: the four reports, the hint, the
 * confirmation, the split, the project assignment and the classification decision. Those actions
 * stay; the tools go. Two of them are SUPERSETS of the tool they replace:
 *
 *   - `mark_hint_done` recomputes the finding first and stores the fingerprint that was on screen,
 *     while the tool stored whatever it found;
 *   - `confirm_classification` refuses a booking that was rebooked by hand, while the tool
 *     confirmed it.
 *
 * The rest of the module holds the actions that did not exist yet: the reads the CLI offered as
 * leaf commands and the two decisions the old refund tool kept in one call — linking a refund and
 * rejecting a candidate are two actions now (`link_refund`, `reject_refund_candidate`).
 *
 * ## What the module does NOT hold
 *
 * The submission. Nothing here transmits to ELSTER, signs a return or locks a period — that is
 * the filing group's business, and it stays the person's (ADR 0008, #299).
 */

import { z } from 'zod';

import { defineCatalogAction } from './group.ts';
import { loadPaperlessConfig } from '../../config/accessors.ts';
import { loadManifest } from '../../config/manifest.ts';
import { resolveEntity } from '../../config/accessors.ts';
import { defaultEntityFor, requireEntity, resolveEntityAccounts } from '../../config/entities.ts';
import { getManifestPath } from '../../config/index.ts';
import { transactionsSummary } from '../../actions/transactions.ts';
import { explainFigure, listFigures } from '../../actions/elster/explain.ts';
import { computeCrossChecks } from '../../actions/elster/cross-checks.ts';
import { elsterStammdaten } from '../../actions/elster/stammdaten.ts';
import { ledgerPeriodStatus } from '../../actions/ledger.ts';
import { getClassificationDecision, getDecisionLog } from '../../actions/classifications.ts';
import {
    erstattungAblehnenFor,
    erstattungVerknuepfenFor,
    erstattungenFor,
    freiVerfuegbarFor,
    hinweiseFor,
    laufendeKostenEntscheidenFor,
    laufendeKostenFor,
    aufteilungenFor,
    projektErgebnisFor,
    zuPruefenFor,
} from '../../actions/elster/elster-views.ts';
import type { ElsterConfig } from '../../config/schema/elster.ts';
import { decidedByOf } from '../decided-by.ts';

/** The year a report is about. */
const yearSchema = z.number().int().min(1990).max(2100).describe('The tax year the report is about, e.g. 2025.');

/** The account scope of a report: an explicit list wins; otherwise the named entity's accounts. */
const accountKeysSchema = z
    .array(z.string())
    .optional()
    .describe('The account keys to include, e.g. ["camt:artcode:Giro"]. Omit to use the named entity’s own accounts.');

/** The manifest path, so a test can point the read at a fixture. */
const manifestPathSchema = z
    .string()
    .optional()
    .describe('Path to the manifest (steuererklaerung.json). Defaults to the app’s own manifest path.');

/**
 * The ELSTER config of the report's entity — fail-loud when the entity has none.
 *
 * The same rule the other report actions apply: a report without a config computes against the
 * wrong scope, so it refuses instead of guessing.
 */
function reportElsterConfig(entityId: string | undefined, path?: string): ElsterConfig {
    const manifest = loadManifest(path ?? getManifestPath());
    const entity = entityId ? requireEntity(manifest, entityId) : defaultEntityFor(manifest, undefined);
    const resolved = resolveEntity(manifest, entity.id);
    if (!resolved.elster) {
        throw new Error(
            `Entität '${resolved.id}' hat keine ELSTER-Config (elster-Abschnitt im steuererklaerung.json fehlt).`,
        );
    }
    return resolved.elster;
}

/**
 * The ELSTER config of the report's entity — TOLERANT, like the tool it replaces.
 *
 * Some reports work without a config: the EÜR then has no year-end adjustments (a raw cash view)
 * and the cross-checks skip the USt/Feststellung checks instead of failing. The report says so
 * (`adjustmentsApplied=false`, status `info`) — so the caller learns that the figures are not the
 * final ones.
 */
function optionalElsterConfig(entityId: string | undefined, path?: string): ElsterConfig | undefined {
    try {
        return reportElsterConfig(entityId, path);
    } catch {
        return undefined;
    }
}

/**
 * The account scope for a report: the explicit keys, else the entity's own accounts expanded
 * against the store's real keys.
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

/**
 * The interval of a recurring-cost series: the action speaks English, the core speaks German.
 *
 * The core's keys are the ones the series detection itself produces (`monatlich`), so they are what
 * the stored decision holds. The action's own vocabulary is English — an agent reads the tool's
 * schema, not the core's.
 */
const INTERVAL_OF = {
    monthly: 'monatlich',
    quarterly: 'vierteljaehrlich',
    'half-yearly': 'halbjaehrlich',
    yearly: 'jaehrlich',
} as const;

/** The decision on a series: the action speaks English, the core speaks German. */
const STATUS_OF = {
    refused: 'abgelehnt',
    ended: 'beendet',
    proposal: 'vorschlag',
} as const;

/** The actions of the ELSTER group: the reads and the decisions the old tools did. */
export const ELSTER_ACTIONS = {
    // ── The reads beside the reports ────────────────────────────────────────────────────────

    /**
     * The drill-down of one figure of the EÜR — the same core function the CLI's
     * `elster explain` calls.
     */
    explain_figure: defineCatalogAction({
        group: 'elster',
        name: 'explain_figure',
        description:
            'Resolve one figure of the yearly EÜR into its derivation: the value, the formula and every contributing booking with its origin (a receipt, a rule or unclassified), the linked document and the signed net and VAT. With `list` the available figure references of the year are named instead. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            year: yearSchema,
            figure: z
                .string()
                .optional()
                .describe(
                    'The figure reference, e.g. "euer:2025:expense:4670" or "euer:2025:total:profit". Omit with `list`.',
                ),
            list: z
                .boolean()
                .optional()
                .describe('Name the available figure references of the year instead of explaining one.'),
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
            const elster = optionalElsterConfig(input.entityId, input.path);
            const scope = reportAccountKeys(input.accountKeys, input.entityId, input.path);
            if (input.list) {
                return listFigures(loadPaperlessConfig(), input.year, { accountKeys: scope, elster });
            }
            if (!input.figure) {
                throw new Error('Provide `figure` (a figure reference) or set `list: true`.');
            }
            return explainFigure(loadPaperlessConfig(), input.figure, {
                year: input.year,
                accountKeys: scope,
                elster,
                entity: input.entityId,
            });
        },
    }),

    /**
     * How much of the bank balance is free — the same core function the CLI's `frei-verfuegbar`
     * calls.
     */
    calculate_available_funds: defineCatalogAction({
        group: 'elster',
        name: 'calculate_available_funds',
        description:
            'How much of one entity’s bank balance is free, and how much of it is the year’s tax reserve: the balance minus the VAT since the last filing, the tax payments due or overdue, the open incoming invoices and the confirmed recurring costs of the next 30 days — plus the year’s tax reserve (the estimate minus the prepayments paid; negative means a refund). Every term carries its derivation; a term without data says why instead of answering 0. A calculation, not a recommendation. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
            year: z.number().optional().describe('The year of the tax reserve. Omit for the year of `today`.'),
            today: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/)
                .optional()
                .describe('The reference day as YYYY-MM-DD. Omit for today.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => freiVerfuegbarFor(input.entityId, { year: input.year, today: input.today }),
    }),

    /**
     * The findings of one entity-year — the same core function the CLI's `hinweise liste` calls.
     */
    list_hints: defineCatalogAction({
        group: 'elster',
        name: 'list_hints',
        description:
            'The findings of one entity-year: each with its key, its level, its title and its text, and — where a check can find something — its status, the bookings it affects, the actions it offers and a fingerprint of the finding. Also the checks before a return goes out and the money checks. With `beforeFiling` only the findings to clear before a return goes out; with `all` also the ones already marked as checked. The wording is advisory and a finding changes nothing. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
            year: yearSchema,
            today: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/)
                .optional()
                .describe('The reference day as YYYY-MM-DD. Omit for today.'),
            all: z.boolean().optional().describe('Also return the findings already marked as checked.'),
            beforeFiling: z
                .boolean()
                .optional()
                .describe('Only the findings to clear before a VAT return or the annual returns go out.'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            hinweiseFor(input.entityId, input.year, {
                today: input.today,
                alle: input.all,
                vorAbgabe: input.beforeFiling,
            }),
    }),

    /**
     * The bookings waiting for a decision — the same core function the CLI's `buchungen
     * zu-pruefen` calls.
     */
    list_bookings_to_review: defineCatalogAction({
        group: 'elster',
        name: 'list_bookings_to_review',
        description:
            'The bookings of one entity-year that wait for a decision: the ones no receipt and no rule classified, and the ones only a catch-all rule caught. Each row carries the booking, its category, where the classification came from and the rule that matched. Bookings already confirmed under their current category are left out. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
            year: yearSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => zuPruefenFor(input.entityId, input.year),
    }),

    /**
     * The incoming payments that may refund an earlier debit — the same core function the CLI's
     * `buchungen erstattungen` calls.
     */
    list_refunds: defineCatalogAction({
        group: 'elster',
        name: 'list_refunds',
        description:
            'The incoming payments of one entity-year that may refund an earlier debit: the open ones, each with its ranked candidates (the earlier debits booked as an expense to the same counterparty, with how much of the refund they can still take), and the ones already linked. Credits a receipt classified, a transfer of one’s own or an income a rule recognised are not offered. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
            year: yearSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => erstattungenFor(input.entityId, input.year),
    }),

    /**
     * The split bookings of one entity-year — or the split view of ONE booking.
     */
    list_splits: defineCatalogAction({
        group: 'elster',
        name: 'list_splits',
        description:
            'The split bookings of one entity-year: each booking with its parts — the number, the category, the gross amount, the VAT rate, whether it is the part that takes the remainder, whether it is a private part and the net, the VAT and the gross it contributes. The booking itself stays unchanged; the split is an overlay. With `transactionId` the answer is that booking’s split view instead: its parts, the categories a part may take, the filed returns of its period, what applies after removing the split and why it cannot be split. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
            year: yearSchema,
            transactionId: z
                .string()
                .optional()
                .describe('One booking: answer with its split view instead of the year’s list.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => aufteilungenFor(input.entityId, input.year, input.transactionId),
    }),

    /**
     * The project result of one entity-year — the same core function the CLI's `projects result`
     * calls.
     */
    show_project_result: defineCatalogAction({
        group: 'elster',
        name: 'show_project_result',
        description:
            'The project result of one entity-year, per project: the revenue (net of the invoices that carry the project’s tracked hours) minus the costs (as the EÜR books them) equals the result, plus the tracked hours and the result per hour. Each project lists the invoices and the expenses, the project rules with how many bookings each assigns now, and per booking the project, where it came from and what applies after taking the assignment back. With `transactionIds` and `projectId` the answer is the PREVIEW of the project rule those bookings share — nothing is written. An internal evaluation, not a tax figure. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
            year: yearSchema,
            projectId: z.string().optional().describe('Only this project (and the rule preview target).'),
            transactionIds: z.array(z.string()).optional().describe('The bookings of the project-rule preview.'),
            pattern: z.string().optional().describe('Override the proposed pattern of the preview.'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            projektErgebnisFor(input.entityId, input.year, {
                projectId: input.projectId,
                transactionIds: input.transactionIds,
                pattern: input.pattern,
            }),
    }),

    /**
     * The recurring costs of one entity — the same core function the CLI's `laufende-kosten liste`
     * calls.
     */
    list_recurring_costs: defineCatalogAction({
        group: 'elster',
        name: 'list_recurring_costs',
        description:
            'The recurring costs of one entity: the debits at a fixed interval (rent, software, insurance) detected over all of its bookings — the same recipient, the interval, the amount that may drift. Split into the undecided proposals, the confirmed ones, the refused ones and the ones that ended. Each series carries its key, the recipient, the interval, the next expected amount, the last payment, whether it is still active and the payments behind it. Not the recurring invoices of one’s own. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe('The workspace entity to answer for. Omit for the first entity with an ELSTER config.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => laufendeKostenFor(input.entityId),
    }),

    /**
     * The ELSTER master data of one entity — the same core function the CLI's `elster stammdaten`
     * calls.
     */
    read_master_data: defineCatalogAction({
        group: 'elster',
        name: 'read_master_data',
        description:
            'The ELSTER master data of one entity: the name, the kind of business, the address as separate fields, the tax number (plus the derived form number and the tax office number), the VAT id, the W-IdNr, the legal form, the kind of income and the kind of taxation. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().describe('The workspace entity to read, by its id in the manifest.'),
        }),
        effects: 'read',
        requiresCapability: 'taxFiling',
        network: false,
        run: (input) => elsterStammdaten(input.entityId),
    }),

    /**
     * The readiness cross-checks of a tax year — the same core function the CLI's `elster crosscheck`
     * calls.
     */
    compute_cross_checks: defineCatalogAction({
        group: 'elster',
        name: 'compute_cross_checks',
        description:
            'The readiness cross-checks of a tax year: the reports reconciled against each other — the quarterly VAT returns against the annual one, the tax account against the declared VAT, the EÜR profit against the determination sheet, the completeness of the bookings and the VAT reconciliation. Each check answers with its status (ok, warn, error or info), what was expected and what was found. A check that does not apply answers with the status info. Read-only.',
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
        run: async (input) =>
            computeCrossChecks(loadPaperlessConfig(), {
                year: input.year,
                accountKeys: reportAccountKeys(input.accountKeys, input.entityId, input.path),
                elster: optionalElsterConfig(input.entityId, input.path),
                entity: input.entityId,
            }),
    }),

    /**
     * The decision log of one booking — the same core function the CLI's `elster reclassify` shows.
     */
    read_decision_log: defineCatalogAction({
        group: 'elster',
        name: 'read_decision_log',
        description:
            'The bookkeeping decision of one booking: its manual category override, the owner’s reason, the acceptance of the AI rationale and who decided — plus the append-only log of every change. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            transactionId: z.string().describe('The id of the booking to read.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => ({
            transactionId: input.transactionId,
            decision: getClassificationDecision(input.transactionId),
            log: getDecisionLog(input.transactionId),
        }),
    }),

    /**
     * The lock status of one entity-year — the same core function the CLI's `elster period status`
     * calls.
     */
    read_period_status: defineCatalogAction({
        group: 'elster',
        name: 'read_period_status',
        description:
            'The lock status of one entity-year in the ledger: whether the tax year is open or locked. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().describe('The entity the tax year belongs to, by its id in the manifest.'),
            year: yearSchema,
        }),
        effects: 'read',
        requiresCapability: 'taxFiling',
        network: false,
        run: async (input) => {
            const status = await ledgerPeriodStatus(input.entityId, input.year);
            return { entity: input.entityId, year: input.year, status: status ?? 'open' };
        },
    }),

    // ── The decisions the old one tool kept in its branches ────────────────────────────────

    /**
     * Link one refund to the debit it refunds — the „yes" branch of the old refund decision.
     */
    link_refund: defineCatalogAction({
        group: 'elster',
        name: 'link_refund',
        description:
            'Link one refund to the debit it refunds: the refund inherits the debit’s category and VAT rate and reduces that expense and its input VAT in the refund’s own year and period — so it CHANGES the EÜR and the VAT figures. Only a candidate the refund list offers can be linked, so several refunds never exceed the debit. Decide only on the owner’s say-so.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe(
                    'The workspace entity the refund belongs to. Omit for the first entity with an ELSTER config.',
                ),
            year: yearSchema,
            transactionId: z.string().describe('The id of the incoming refund.'),
            originalTransactionId: z.string().describe('The id of the debit to link the refund to.'),
            decidedBy: z.string().optional().describe('Who decided — a person id, "cli", "mcp" or a model id.'),
        }),
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input, context) =>
            erstattungVerknuepfenFor(
                input.entityId,
                input.year,
                input.transactionId,
                input.originalTransactionId,
                decidedByOf(context, input.decidedBy),
            ),
    }),

    /**
     * Reject one candidate of a refund — the „no" branch of the old refund decision.
     */
    reject_refund_candidate: defineCatalogAction({
        group: 'elster',
        name: 'reject_refund_candidate',
        description:
            'Reject one candidate of a refund: this debit is not the one the refund pays back. The candidate is not offered again; the refund stays open. Decide only on the owner’s say-so.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe(
                    'The workspace entity the refund belongs to. Omit for the first entity with an ELSTER config.',
                ),
            year: yearSchema,
            transactionId: z.string().describe('The id of the incoming refund.'),
            originalTransactionId: z.string().describe('The id of the candidate to reject.'),
            decidedBy: z.string().optional().describe('Who decided — a person id, "cli", "mcp" or a model id.'),
        }),
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        run: (input, context) =>
            erstattungAblehnenFor(
                input.entityId,
                input.year,
                input.transactionId,
                input.originalTransactionId,
                decidedByOf(context, input.decidedBy),
            ),
    }),

    /**
     * The owner’s decision on one recurring-cost series — the same core function the CLI's
     * `laufende-kosten entscheiden` calls.
     */
    decide_recurring_cost: defineCatalogAction({
        group: 'elster',
        name: 'decide_recurring_cost',
        description:
            'The owner’s decision on one recurring-cost series: confirm it (with a corrected interval or amount), refuse it, end it or take the decision back. Stored per entity; it changes no figure of the EÜR. Only the confirmed and active series are counted as a cost of the next 30 days. Decide only on the owner’s say-so.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .optional()
                .describe(
                    'The workspace entity the series belongs to. Omit for the first entity with an ELSTER config.',
                ),
            key: z.string().describe('The key of the series, as the recurring-cost list names it.'),
            status: z.enum(['confirmed', 'refused', 'ended', 'proposal']).describe('The decision to record.'),
            interval: z
                .enum(['monthly', 'quarterly', 'half-yearly', 'yearly'])
                .optional()
                .describe('The corrected interval. Only with the status confirmed.'),
            amount: z
                .number()
                .positive()
                .optional()
                .describe('The corrected amount, in EUR. Only with the status confirmed.'),
        }),
        effects: 'local',
        onCopy: 'live',
        idempotent: true,
        run: (input) => {
            if (input.status !== 'confirmed' && (input.interval != null || input.amount != null)) {
                throw new Error('`interval` and `amount` only go with the status "confirmed".');
            }
            const entscheidung =
                input.status === 'confirmed'
                    ? {
                          status: 'bestaetigt' as const,
                          abstand: input.interval ? INTERVAL_OF[input.interval] : undefined,
                          betrag: input.amount,
                      }
                    : { status: STATUS_OF[input.status] };
            return laufendeKostenEntscheidenFor(input.entityId, input.key, entscheidung);
        },
    }),
} as const;

/** The actions of the ELSTER group, as a list, for the catalog's `define` calls. */
export function listElsterActions() {
    return Object.values(ELSTER_ACTIONS);
}

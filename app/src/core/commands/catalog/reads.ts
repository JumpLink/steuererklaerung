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
 * The reports are the reads an agent needs most: what did the bookkeeping say about this year, and
 * is the filing ready? Every one takes its entity, its accounts and its period from
 * `report-scope.ts`, which the XML builds and the ERiC checks use too.
 */

import { z } from 'zod';

import { aufgabebilanzReport } from '../../actions/elster/aufgabebilanz.ts';
import { estReport } from '../../actions/elster/est.ts';
import { euerReport } from '../../actions/elster/euer.ts';
import { feststellungReport } from '../../actions/elster/feststellung.ts';
import { yearAggregate, type FormScope } from '../../actions/elster/form-build.ts';
import { gewstReport } from '../../actions/elster/gewst.ts';
import { usteAnpassungen, usteReport, usteVordruckRows } from '../../actions/elster/uste.ts';
import { aggregateUstvaDerPeriode, entityUsesPaperless } from '../../actions/elster/ustva.ts';
import { buildReportJson } from '../../actions/elster/report.ts';
import { loadPaperlessConfig } from '../../config/accessors.ts';
import { computeUsteFormFigures } from '../../elster/uste-aggregate.ts';
import { withPeriod } from '../../config/index.ts';
import { defineCatalogAction } from './group.ts';
import {
    accountKeysSchema,
    accountsOf,
    businessEntitySchema,
    elsterOf,
    estOf,
    monthSchema,
    privateEntitySchema,
    quarterSchema,
    reportEntity,
    taxYearSchema,
} from './report-scope.ts';

/** The manifest path, so a test can point the read at a fixture. */
const manifestPathSchema = z
    .string()
    .optional()
    .describe('Path to the manifest (steuererklaerung.json). Defaults to the app’s own manifest path.');

/** The input every annual report shares. */
const annualInput = z.object({
    year: taxYearSchema,
    entityId: businessEntitySchema,
    accountKeys: accountKeysSchema,
    path: manifestPathSchema,
});

/** The scope of an annual business report. The entity needs an ELSTER config. */
function annualScope(input: z.infer<typeof annualInput>): FormScope & { elster: NonNullable<FormScope['elster']> } {
    const entity = reportEntity(input.entityId, 'business', input.path);
    return {
        entityId: entity.id,
        year: input.year,
        elster: elsterOf(entity),
        accountKeys: accountsOf(entity, input.accountKeys),
    };
}

/**
 * The read actions of the catalog, by name.
 *
 * They are NOT registered here — the catalog's `index.ts` defines them, so the catalog stays the
 * one list. This module only holds the actions' bodies, which keeps `index.ts` readable.
 */
export const READ_ACTIONS = {
    /** The private income-tax estimate of a year: the waterfall, the tax themes and the likely refund. */
    est_report: defineCatalogAction({
        group: 'elster',
        name: 'est_report',
        description:
            'Read the private income-tax estimate (ESt) for one tax year: the income waterfall, the tax themes and the likely refund, computed from the entity’s ESt config and its transactions. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            year: taxYearSchema,
            entityId: privateEntitySchema,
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
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        run: (input) => {
            const entity = reportEntity(input.entityId, 'privat', input.path);
            return estReport(estOf(entity), input.year, {
                accountKeys: accountsOf(entity, input.accountKeys),
                detail: input.detail ?? false,
            });
        },
    }),

    /**
     * The VAT return of a period: the outgoing and the incoming invoices, the amounts and the
     * validation of the required details.
     */
    ustva_report: defineCatalogAction({
        group: 'elster',
        name: 'ustva_report',
        description:
            'Read the VAT return (USt-VA) of one period: the outgoing and the incoming invoices, the amounts, and the validation of the details the tax office requires. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: businessEntitySchema,
            year: taxYearSchema.optional().describe('The year of the period. Omit for the period in the settings.'),
            quarter: quarterSchema,
            month: monthSchema,
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        requiresCapability: 'vatReturn',
        run: async (input) => {
            const config = withPeriod(elsterOf(reportEntity(input.entityId, 'business', input.path)), input);
            return buildReportJson(await aggregateUstvaDerPeriode(config));
        },
    }),

    /** The cash-basis year aggregate of the bookkeeping (EÜR): the profit and loss the tax office asks for. */
    euer_report: defineCatalogAction({
        group: 'elster',
        name: 'euer_report',
        description:
            'Read the cash-basis year aggregate (EÜR) of the bookkeeping for one tax year: the income and the expenses by category from every booking, with the year-end adjustments when the entity has an ELSTER config. With `by` "documents" the answer is a cross-check instead: the invoices in Paperless against the bookings. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: annualInput.extend({
            by: z
                .enum(['transactions', 'documents'])
                .optional()
                .describe('transactions (default): the EÜR from the bookings. documents: the Paperless cross-check.'),
            detail: z.boolean().optional().describe('Include the per-transaction rows of the aggregate.'),
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const entity = reportEntity(input.entityId, 'business', input.path);
            const accountKeys = accountsOf(entity, input.accountKeys);
            if (input.by === 'documents') {
                if (!entityUsesPaperless(entity.id)) {
                    throw new Error(`Entity "${entity.id}" keeps its documents in the app, not in Paperless.`);
                }
                return euerReport(loadPaperlessConfig(), input.year, { accountKeys });
            }
            return yearAggregate(
                { entityId: entity.id, year: input.year, elster: entity.elster, accountKeys },
                input.detail ?? false,
            );
        },
    }),

    /** The annual VAT return: the year’s figures, the form lines they go into and the closing balance. */
    uste_report: defineCatalogAction({
        group: 'elster',
        name: 'uste_report',
        description:
            'Read the annual VAT return (USt-Jahreserklärung) for one tax year: the year’s VAT summary, the closing balance against the filed quarterly returns, the figures as the form computes them (`formFigures`), the form line each one goes into (`vordruck`) and the adjustments behind them (`anpassungen`). Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        requiresCapability: 'vatReturn',
        network: true,
        run: async (input) => {
            const scope = annualScope(input);
            const report = await usteReport(loadPaperlessConfig(), scope.elster, input.year, {
                accountKeys: scope.accountKeys,
                entityId: scope.entityId,
                agg: await yearAggregate(scope),
            });
            return {
                ...report,
                formFigures: computeUsteFormFigures(report),
                vordruck: usteVordruckRows(report, input.year),
                anpassungen: usteAnpassungen(report, scope.elster, input.year),
            };
        },
    }),

    /** The trade-tax assessment (GewSt): the taxable profit and the measure. */
    gewst_report: defineCatalogAction({
        group: 'elster',
        name: 'gewst_report',
        description:
            'Read the trade-tax assessment (Gewerbesteuer) for one tax year: the taxable profit derived from the bookkeeping profit and the measure of the tax. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        requiresCapability: 'tradeTax',
        network: true,
        run: async (input) => {
            const scope = annualScope(input);
            return gewstReport(loadPaperlessConfig(), scope.elster, input.year, {
                accountKeys: scope.accountKeys,
                agg: await yearAggregate(scope),
            });
        },
    }),

    /**
     * The determination sheet of a partnership (Gesonderte und einheitliche Feststellung): the
     * distribution of the profit and the EÜR figures.
     */
    feststellung_report: defineCatalogAction({
        group: 'elster',
        name: 'feststellung_report',
        description:
            'Read the determination sheet (Gesonderte und einheitliche Feststellung) for one tax year: the distribution of the profit among the partners and the EÜR figures the tax office asks for. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        requiresCapability: 'taxFiling',
        network: true,
        run: async (input) => {
            const scope = annualScope(input);
            return feststellungReport(loadPaperlessConfig(), scope.elster, input.year, {
                accountKeys: scope.accountKeys,
                agg: await yearAggregate(scope),
            });
        },
    }),

    /** The final accounts of a business that is being wound up (Aufgabebilanz). */
    aufgabebilanz_report: defineCatalogAction({
        group: 'elster',
        name: 'aufgabebilanz_report',
        description:
            'Read the final accounts of a business that is being wound up (Aufgabebilanz) for one tax year: the closing balance sheet, the transitional profit and the reconciliation to the running profit of the EÜR. Read-only: nothing is written and nothing is journaled. Returns the whole report as data.',
        schemaVersion: 1,
        input: annualInput,
        effects: 'read',
        network: true,
        requiresCapability: 'taxFiling',
        run: async (input) => {
            const scope = annualScope(input);
            return aufgabebilanzReport(loadPaperlessConfig(), scope.elster, input.year, {
                accountKeys: scope.accountKeys,
                agg: await yearAggregate(scope),
            });
        },
    }),
} as const;

/** The read actions as a list, for the catalog's `define` calls. */
export function listReadActions() {
    return Object.values(READ_ACTIONS);
}

/**
 * One tax form of one entity and year, computed once and ready to become a file: the XML for ERiC,
 * the USt-VA file the portal imports, and the check sheet.
 *
 * `blockers` name what makes the figures wrong or incomplete, so no file for the tax office may be
 * written while there are any. `warnings` are for the person to read; they stop nothing.
 */

import { loadPaperlessConfig, periodLabel, type ElsterConfig, type EstConfig } from '../../config/index.ts';
import { buildEuerEds, buildFeststellungEds, buildGewstEds, buildUsteEds, buildUstvaEds } from '../../elster/index.ts';
import type { EuerBetrieb } from '../../elster/euer-xml.ts';
import type { EuerTxAggregate } from '../../elster/euer-transactions.ts';
import type { UstvaAggregateWithDetails } from '../../elster/ustva-aggregate.ts';
import { buildEstEds } from '../../elster/est-xml.ts';
import { buildUstvaPortalUploadForPeriod } from '../../elster/ustva-xml.ts';
import { _, _n, fmt } from '../../lib/i18n.ts';
import { estReport } from './est.ts';
import { euerReportByTransactions } from './euer.ts';
import { feststellungReport } from './feststellung.ts';
import { gewstReport } from './gewst.ts';
import type { FilingFormType } from './snapshots.ts';
import {
    estToSteuerblatt,
    euerToSteuerblatt,
    feststellungToSteuerblatt,
    gewstToSteuerblatt,
    ustvaToSteuerblatt,
    usteToSteuerblatt,
} from './steuerblatt-pdf.ts';
import type { SteuerblattModel } from '@steuererklaerung/invoice-pdf';
import { usteReport } from './uste.ts';
import { aggregateUstvaDerPeriode, entityUsesPaperless } from './ustva.ts';
import { validateUstvaDetails } from './validate.ts';

/** What a form is computed for. A business form needs `elster`, the income tax return `est`. */
export interface FormScope {
    entityId: string;
    year: number;
    accountKeys: string[];
    /** With the USt-VA period of this call folded in. */
    elster?: ElsterConfig;
    est?: EstConfig;
}

export interface BuiltForm {
    /** The form in the ERiC envelope: what ERiC checks and sends. No portal imports it. */
    ericXml(): string;
    /** The file Mein ELSTER imports. Only the USt-VA has one; the annual returns are typed in. */
    portalFile?(): Uint8Array;
    sheet(): SteuerblattModel;
    /** The file name without its ending, for example `ustva-gbr-2025-Q1`. */
    fileStem: string;
    blockers: string[];
    warnings: string[];
}

/** The year's bookings of an entity as the EÜR sees them. Asks Paperless only if the entity uses it. */
export function yearAggregate(scope: FormScope, detail = false): Promise<EuerTxAggregate> {
    return euerReportByTransactions(loadPaperlessConfig(), scope.year, {
        accountKeys: scope.accountKeys,
        elster: scope.elster,
        detail,
        noPaperless: !entityUsesPaperless(scope.entityId),
    });
}

function requireElster(scope: FormScope): ElsterConfig {
    if (scope.elster) return scope.elster;
    throw new Error(`Entität '${scope.entityId}' hat keine ELSTER-Config.`);
}

function requireBetrieb(config: ElsterConfig): EuerBetrieb {
    if (config.betrieb) return config.betrieb;
    throw new Error('The ELSTER config has no `betrieb` block (name, strasse, plz, ort, art).');
}

function unclassifiedWarning(agg: EuerTxAggregate): string[] {
    const n = agg.coverage.unclassified.length;
    if (n === 0) return [];
    return [
        fmt(
            _n(
                '{n} booking has no category yet. Settle it before you file.',
                '{n} bookings have no category yet. Settle them before you file.',
                n,
            ),
            { n },
        ),
    ];
}

/** What the documents of a USt-VA still lack, split into what stops a file and what only needs a look. */
export function ustvaFindings(result: UstvaAggregateWithDetails): { blockers: string[]; warnings: string[] } {
    const v = validateUstvaDetails(result);
    const ids = (list: number[]) => list.map((id) => `#${id}`).join(', ');
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (v.missingRequiredOutgoing.length > 0)
        blockers.push(
            fmt(_('Outgoing invoices without a net or tax amount: {ids}. Fill them in first.'), {
                ids: ids(v.missingRequiredOutgoing),
            }),
        );
    if (v.missingRequiredIncoming.length > 0)
        blockers.push(
            fmt(_('Incoming invoices without a tax amount: {ids}. Fill them in first.'), {
                ids: ids(v.missingRequiredIncoming),
            }),
        );
    for (const m of result.missingBmfRates)
        blockers.push(
            fmt(
                _(
                    'Document #{id} is not in the figures: there is no BMF exchange rate for {currency} in {month}. Import the rates first.',
                ),
                { id: m.id, currency: m.currency, month: m.month },
            ),
        );
    for (const m of v.qontoMismatches)
        warnings.push(
            fmt(_('Document #{id}: the bank booked {bank} €, the invoice says {invoice} €.'), {
                id: m.id,
                bank: m.qontoAmount.toFixed(2),
                invoice: m.invoiceAmount.toFixed(2),
            }),
        );
    for (const c of v.currencySkipped)
        warnings.push(
            fmt(
                _('Document #{id}: the invoice is in {invoice}, the booking in {bank}. The amounts were not compared.'),
                {
                    id: c.id,
                    invoice: c.invoiceCurrency,
                    bank: c.qontoCurrency,
                },
            ),
        );
    if (v.missingQontoFields.length > 0)
        warnings.push(
            fmt(_('Linked to a booking, but without its amount or currency: {ids}. Match them with the bank again.'), {
                ids: ids(v.missingQontoFields.map((f) => f.id)),
            }),
        );
    return { blockers, warnings };
}

async function buildUstva(scope: FormScope): Promise<BuiltForm> {
    const config = requireElster(scope);
    const result = await aggregateUstvaDerPeriode(config);
    return {
        ericXml: () => buildUstvaEds(result.aggregate, config),
        portalFile: () => buildUstvaPortalUploadForPeriod(result.aggregate, config, config.period).bytes,
        sheet: () => ustvaToSteuerblatt(result.aggregate, config, { missingBmfRates: result.missingBmfRates }),
        fileStem: `ustva-${scope.entityId}-${periodLabel(config.period)}`,
        ...ustvaFindings(result),
    };
}

function buildEst(scope: FormScope): BuiltForm {
    const { est, year } = scope;
    if (!est) throw new Error(`Entität '${scope.entityId}' hat keine ESt-Config.`);
    // The single bookings are needed: E10 lists the medical costs, donations and §35a costs one by one.
    const report = estReport(est, year, { accountKeys: scope.accountKeys, detail: true });
    return {
        ericXml: () => buildEstEds(est, report.inputs, report.aggregate),
        sheet: () => estToSteuerblatt(report, est),
        fileStem: `est-${scope.entityId}-${year}`,
        blockers: [],
        warnings: [],
    };
}

/** Compute one form. Every annual business form comes from the same aggregate of the year's bookings. */
export async function buildForm(form: FilingFormType, scope: FormScope): Promise<BuiltForm> {
    if (form === 'est') return buildEst(scope);
    if (form === 'ustva') return buildUstva(scope);

    const { year, accountKeys } = scope;
    const config = requireElster(scope);
    const agg = await yearAggregate(scope);
    const common = {
        fileStem: `${form}-${scope.entityId}-${year}`,
        blockers: [],
        warnings: unclassifiedWarning(agg),
    };
    const paperless = loadPaperlessConfig();
    switch (form) {
        case 'euer':
            return {
                ...common,
                ericXml: () => buildEuerEds(agg, config, requireBetrieb(config)),
                sheet: () => euerToSteuerblatt(agg, config),
            };
        case 'uste': {
            const u = await usteReport(paperless, config, year, { accountKeys, agg, entityId: scope.entityId });
            return {
                ...common,
                ericXml: () => buildUsteEds(u, config, requireBetrieb(config)),
                sheet: () => usteToSteuerblatt(u, config),
            };
        }
        case 'gewst': {
            const report = await gewstReport(paperless, config, year, { accountKeys, agg });
            return {
                ...common,
                ericXml: () => buildGewstEds(report.result, config, requireBetrieb(config), year),
                sheet: () => gewstToSteuerblatt(report, config, year),
            };
        }
        case 'feststellung': {
            const report = await feststellungReport(paperless, config, year, { accountKeys, agg });
            return {
                ...common,
                ericXml: () => buildFeststellungEds(report.result, config, requireBetrieb(config)),
                sheet: () => feststellungToSteuerblatt(report, config),
            };
        }
    }
}

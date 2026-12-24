/**
 * Gewerbesteuer report: orchestrate the EÜR aggregate, run the GewSt computation, and
 * print the Gewerbeertrag → Messbetrag breakdown. For the dissolved GbR the Messbetrag
 * is €0 (profit ≪ €24.500 Freibetrag) — the declaration is filed regardless.
 */

import { round2 } from '../../lib/money.ts';
import type { SyncConfig } from '../../config/index.ts';
import type { ElsterConfig, ElsterGewerbe } from '../../config/index.ts';
import { computeGewst, type GewstResult, type GewstHinzurechnungen, type GewstKuerzungen } from '../../elster/gewst.ts';
import { euerReportByTransactions, totalSonderbetriebsausgaben } from './euer.ts';
import type { EuerTxAggregate } from '../../elster/euer-transactions.ts';

/** Map config Hinzurechnungen (snake_case) to the GewSt compute shape (camelCase). */
export function mapHinz(h: ElsterGewerbe['hinzurechnungen']): GewstHinzurechnungen | undefined {
    if (!h) return undefined;
    return {
        finanzierungsanteile: h.finanzierungsanteile,
        streubesitzdividenden: h.streubesitzdividenden,
        verlustanteilePersGes: h.verlustanteile_pers_ges,
        sonstige: h.sonstige,
    };
}

/** Map config Kürzungen (snake_case) to the GewSt compute shape (camelCase). */
export function mapKuerz(k: ElsterGewerbe['kuerzungen']): GewstKuerzungen | undefined {
    if (!k) return undefined;
    return {
        grundbesitz: k.grundbesitz,
        gewinnanteilePersGes: k.gewinnanteile_pers_ges,
        spenden: k.spenden,
        sonstige: k.sonstige,
    };
}

export interface GewstReport {
    result: GewstResult;
    euer: EuerTxAggregate;
}

/** Compute the GewSt for the year from the transaction-driven EÜR profit. */
export async function gewstReport(
    syncConfig: SyncConfig,
    elster: ElsterConfig,
    year: number,
    options: { accountKeys?: string[]; agg?: EuerTxAggregate } = {},
): Promise<GewstReport> {
    if (!elster.gewerbe) {
        throw new Error('No `gewerbe` block in the ELSTER config (gemeinde, hebesatz) — cannot compute GewSt.');
    }
    const euer =
        options.agg ?? (await euerReportByTransactions(syncConfig, year, { accountKeys: options.accountKeys, elster }));
    // The Gewerbeertrag of the Mitunternehmerschaft is the Gesamthandsgewinn (EÜR) less
    // the partners' Sonderbetriebsausgaben and the GewSt-free §24 nachträgliche Posten
    // (auto-classified post-Aufgabe bookings + config nachtraegliche_posten, via the aggregate).
    const result = computeGewst({
        profit: round2(euer.totals.profit - totalSonderbetriebsausgaben(elster) - euer.totals.nachtraeglichNet),
        hinzurechnungen: mapHinz(elster.gewerbe.hinzurechnungen),
        kuerzungen: mapKuerz(elster.gewerbe.kuerzungen),
        hebesatz: elster.gewerbe.hebesatz,
        gemeinde: elster.gewerbe.gemeinde,
        year,
    });
    return { result, euer };
}

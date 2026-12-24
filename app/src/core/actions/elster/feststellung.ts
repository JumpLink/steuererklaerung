/**
 * Feststellungs-Datenblatt (interim): orchestrate the EÜR aggregate, allocate the
 * profit to the Gesellschafter, and print the figures to transcribe into Mein ELSTER's
 * Feststellung Hauptvordruck + Anlage FE — paired with the Anlage-EÜR Kennzahlen so the
 * GbR return can be filed manually now. The later full Feststellung XML reuses the same
 * {@link computeFeststellung}.
 */

import { round2 } from '../../lib/money.ts';
import type { SyncConfig } from '../../config/index.ts';
import type { ElsterConfig, ElsterGesellschafter } from '../../config/index.ts';
import { computeFeststellung, type FeststellungResult, type Gesellschafter } from '../../elster/feststellung.ts';
import { euerReportByTransactions, sonderbetriebsausgabenMap, buildAufgabegewinn } from './euer.ts';
import type { AufgabegewinnResult } from '../../elster/betriebsaufgabe.ts';
import type { EuerTxAggregate } from '../../elster/euer-transactions.ts';

/** Map a config Gesellschafter (snake_case) to the pure-function shape (camelCase). */
export function toGesellschafter(c: ElsterGesellschafter): Gesellschafter {
    return { id: c.id, name: c.name, steuerId: c.steuer_id, quote: c.quote, finanzamt: c.finanzamt };
}

export interface FeststellungReport {
    result: FeststellungResult;
    euer: EuerTxAggregate;
    /** The Betriebsaufgabe breakdown (per-asset gemeiner Wert vs. Restbuchwert), if any. */
    aufgabe?: AufgabegewinnResult;
}

/** Compute the GbR profit allocation for the year from the transaction-driven EÜR. */
export async function feststellungReport(
    syncConfig: SyncConfig,
    elster: ElsterConfig,
    year: number,
    options: { accountKeys?: string[]; agg?: EuerTxAggregate } = {},
): Promise<FeststellungReport> {
    if (elster.gesellschafter.length === 0) {
        throw new Error('No `gesellschafter` configured in the ELSTER config — cannot allocate the GbR profit.');
    }
    const euer =
        options.agg ?? (await euerReportByTransactions(syncConfig, year, { accountKeys: options.accountKeys, elster }));
    const aufgabe = buildAufgabegewinn(elster, year);
    const result = computeFeststellung(
        round2(euer.totals.profit),
        elster.gesellschafter.map(toGesellschafter),
        year,
        sonderbetriebsausgabenMap(elster),
        aufgabe?.aufgabegewinn ?? 0,
    );
    return { result, euer, aufgabe: aufgabe ?? undefined };
}

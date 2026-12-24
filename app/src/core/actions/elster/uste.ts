/**
 * USt-Jahreserklärung report: orchestrate the EÜR aggregate and produce the annual VAT
 * figures (taxable revenue by rate, input/output VAT, Zahllast) plus the closing balance
 * against the already-filed Voranmeldungen.
 */

import type { SyncConfig } from '../../config/index.ts';
import type { ElsterConfig } from '../../config/index.ts';
import {
    aggregateUsteFromEuerTx,
    computeUsteFormFigures,
    type UsteAggregate,
    type UsteEntnahme,
    type UsteFormFigures,
} from '../../elster/uste-aggregate.ts';
import type { EuerTxAggregate } from '../../elster/euer-transactions.ts';
import {
    buildUsteVordruckRows,
    buildUsteAnpassungen,
    type UsteAnpassung,
    type UsteVordruckRow,
} from '../../elster/vordruck-lines.ts';
import { euerReportByTransactions, buildAufgabegewinn } from './euer.ts';
import { prepaidVatFromFilings } from '../filings.ts';

/**
 * Compute the annual UStE figures for the year from the transaction-driven EÜR.
 *
 * The already-filed Vorauszahlungen (subtracted from the annual Zahllast to get the
 * Abschlusszahlung) are read from the filings register when it holds USt-VA entries for the
 * year — the authoritative record of what was actually filed — and only fall back to the manual
 * `uste.prepaid_vat` config when the register is empty. `entityId` defaults to the config's
 * ledger `entity_id`; the register lookup is alias-tolerant (gbr ⇔ artcode).
 */
export async function usteReport(
    syncConfig: SyncConfig,
    elster: ElsterConfig,
    year: number,
    options: { accountKeys?: string[]; entityId?: string; agg?: EuerTxAggregate } = {},
): Promise<UsteAggregate> {
    // Reuse a pre-computed EÜR aggregate when the caller has one (web/app cache) — one derivation
    // path, no extra Paperless fetch.
    const euer =
        options.agg ?? (await euerReportByTransactions(syncConfig, year, { accountKeys: options.accountKeys, elster }));
    const entityId = options.entityId ?? elster.entity_id;
    const fromRegister = entityId ? prepaidVatFromFilings(entityId, year) : null;
    const prepaidVat = fromRegister ?? elster.uste?.prepaid_vat ?? 0;
    const source: 'register' | 'config' = fromRegister != null ? 'register' : 'config';
    return {
        ...aggregateUsteFromEuerTx(
            euer,
            prepaidVat,
            usteEntnahme(elster, year),
            elster.adjustments?.vorsteuer_ohne_zahlung,
        ),
        prepaidVatSource: source,
    };
}

/**
 * The Betriebsaufgabe assets whose withdrawal is a §3 Abs. 1b supply, for the year the Aufgabe
 * actually falls in. Reuses {@link buildAufgabegewinn} (same gemeine Werte as the Aufgabegewinn),
 * and drops assets flagged `vorsteuerabzug: false` — without an input-tax deduction on acquisition
 * there is no deemed supply. Returns undefined when the entity has no Aufgabe in `year`.
 */
export function usteEntnahme(elster: ElsterConfig, year: number): UsteEntnahme | undefined {
    const aufgabe = buildAufgabegewinn(elster, year);
    if (!aufgabe) return undefined;
    if (!aufgabe.datum.startsWith(String(year))) return undefined;
    const ohneVorsteuer = new Set(
        [...(elster.adjustments?.anlageverzeichnis ?? []), ...(elster.adjustments?.gwg ?? [])]
            .filter((a) => a.vorsteuerabzug === false)
            .map((a) => a.id),
    );
    const steuerbar = aufgabe.assets.filter((a) => !ohneVorsteuer.has(a.id));
    const realteilung = steuerbar.filter((a) => a.realteilung);
    return {
        assets: steuerbar
            .filter((a) => !a.realteilung)
            .map((a) => ({ bezeichnung: a.bezeichnung, gemeinerWert: a.gemeinerWert })),
        ...(realteilung.length
            ? { lieferungen: realteilung.map((a) => ({ bezeichnung: a.bezeichnung, gemeinerWert: a.gemeinerWert })) }
            : {}),
    };
}

/**
 * The "stille Anpassungen" for the UStE, extracted from the ElsterConfig + the aggregate's
 * Betriebsaufgabe-Entnahme. Thin adapter over {@link buildUsteAnpassungen} (the pure, testable core).
 */
export function usteAnpassungen(u: UsteAggregate, elster: ElsterConfig, year: number): UsteAnpassung[] {
    return buildUsteAnpassungen(
        {
            privatanteile: elster.adjustments?.privatanteile,
            entnahmeAssets: u.entnahmeAssets,
            realteilungAssets: u.realteilungAssets,
            sonderbetriebsausgaben: elster.adjustments?.sonderbetriebsausgaben,
        },
        year,
    );
}

/** Build the Vordruckzeilen mapping rows for the given year (unmapped figures → stderr warning). */
export function usteVordruckRows(u: UsteAggregate, year: number): UsteVordruckRow[] {
    return buildUsteVordruckRows(computeUsteFormFigures(u), year, (m) => console.error(m));
}

export type { UsteFormFigures };
export type { UsteAnpassung, UsteVordruckRow };

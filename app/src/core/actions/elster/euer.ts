/**
 * Anlage-EÜR report: orchestrates document loading + the pure aggregate, prints
 * a human-readable summary, and produces a Kennzahlen sheet (EÜR line → amount)
 * for direct transcription into Mein ELSTER.
 */

import type { SyncConfig } from '../../config/index.ts';
import type { ElsterConfig } from '../../config/index.ts';
import { loadManifest, defaultAccountScope } from '../../config/index.ts';
import { round2 } from '../../lib/money.ts';
import { fetchInvoiceDocsInPeriod } from '@steuererklaerung/dms';
import { searchTransactions, searchAccountKeys, transactionsSummary } from '../transactions.ts';
import { aggregateEuer, type EuerAggregate, type EuerCategoryTotal } from '../../elster/euer-aggregate.ts';
import { enrichWithPaypal } from '../../lib/transactions/paypal-enrich.ts';
import { computeAfa, type Anlagegut } from '../../elster/afa.ts';
import { computeAufgabegewinn, type AufgabeAnsatz, type AufgabegewinnResult } from '../../elster/betriebsaufgabe.ts';
import {
    aggregateEuerByTransactions,
    apportionDocAcrossTransactions,
    type EuerAdjustments,
    type EuerTxAggregate,
    type TxClassifyRules,
    type TxDocInfo,
} from '../../elster/euer-transactions.ts';
import { loadManualOverrides } from '../classifications.ts';
import { loadEuerErstattungen } from '../erstattungen.ts';
import { loadAufteilungen } from '../aufteilungen.ts';
import { lapwatch } from '@steuererklaerung/shared';
import { getCustomFieldValue, parseMonetaryValue } from '@steuererklaerung/paperless';
import {
    getSelectFieldLabel,
    selectOptionIdToLabel,
    parseTaxRateValue,
    ACCOUNTING_CATEGORY_OPTIONS,
    SALE_TYPE_OPTIONS,
} from '../../lib/select-field-constants.ts';

/** Map the config Anlagegut (snake_case) to the AfA engine's camelCase shape. */
function toAnlagegut(a: NonNullable<ElsterConfig['adjustments']>['anlageverzeichnis'][number]): Anlagegut {
    return {
        id: a.id,
        bezeichnung: a.bezeichnung,
        anschaffung: a.anschaffung,
        ahk: a.ahk,
        nutzungsdauerJahre: a.nutzungsdauer_jahre,
        restbuchwertAnfang: a.restbuchwert_anfang,
        erinnerungswert: a.erinnerungswert,
        art: a.art,
    };
}

/**
 * Derive the EÜR's non-cash year-end adjustments (AfA + Privatanteile) from the ELSTER
 * config for the year. AfA is computed from the Anlageverzeichnis (pro-rata to a
 * Betriebsaufgabe) unless `afa_override` is set; Privatanteile become deemed income +
 * their output VAT. Sonderbetriebsausgaben are NOT here — they belong to the Feststellung.
 */
export function buildEuerAdjustments(elster: ElsterConfig, year: number): EuerAdjustments {
    const a = elster.adjustments;
    if (!a) return {};
    const afa =
        a.afa_override != null
            ? round2(a.afa_override)
            : computeAfa(a.anlageverzeichnis.map(toAnlagegut), year, elster.business_end_date).totalAfa;
    // Privatanteile (deemed private use of business goods/services) only accrue while the business
    // is active. Skip years entirely outside the [start, end] window so a dissolved GbR shows no
    // Privatanteil after its Betriebsaufgabe (e.g. the phone Privatanteil must not reappear in 2026
    // once nachträgliche §24 posten pull that year into a report). The end year keeps the full
    // configured amount — the user sets the year's value; no mid-year proration here.
    const startYear = elster.business_start_date ? Number(elster.business_start_date.slice(0, 4)) : null;
    const endYear = elster.business_end_date ? Number(elster.business_end_date.slice(0, 4)) : null;
    const withinBusiness = (startYear == null || year >= startYear) && (endYear == null || year <= endYear);
    const privatanteile = withinBusiness
        ? a.privatanteile.map((p) => ({
              bezeichnung: p.bezeichnung,
              net: round2(p.netto),
              vat: round2(p.netto * p.ust_satz),
          }))
        : [];
    // Nachträgliche §24 Posten only count in the year the money flowed (by datum).
    const nachtraeglich = a.nachtraegliche_posten
        .filter((p) => p.datum.slice(0, 4) === String(year))
        .map((p) => ({
            bezeichnung: p.bezeichnung,
            net: round2(p.netto),
            vat: round2(p.netto * p.ust_satz),
            art: p.art,
        }));
    return { afa, afaCount: a.anlageverzeichnis.length || (afa > 0 ? 1 : 0), privatanteile, nachtraeglich };
}

/**
 * Map the config's `elster.klassifizierung` (snake_case, user-facing) to the pure rule chain's
 * shape. Same split as {@link buildEuerAdjustments}: the config module owns the wire format, the
 * `elster/` core owns the computation shape and never imports config.
 */
export function buildTxClassifyRules(elster: ElsterConfig | undefined): TxClassifyRules | undefined {
    const k = elster?.klassifizierung;
    if (!k) return undefined;
    return {
        eigeneKonten: k.eigene_konten,
        privatGegenseiten: k.privat_gegenseiten,
        gesellschafterGegenseiten: k.gesellschafter_gegenseiten,
        kskKennungen: k.ksk_kennungen,
        erloesGegenseiten: k.erloes_gegenseiten,
        aufwandRegeln: k.aufwand_regeln,
    };
}

/** Per-Gesellschafter Sonderbetriebsausgaben (id → Σ betrag) from the config adjustments. */
export function sonderbetriebsausgabenMap(elster: ElsterConfig): Record<string, number> {
    const map: Record<string, number> = {};
    for (const s of elster.adjustments?.sonderbetriebsausgaben ?? []) {
        map[s.gesellschafter_id] = round2((map[s.gesellschafter_id] ?? 0) + s.betrag);
    }
    return map;
}

/** Σ of all partners' Sonderbetriebsausgaben (reduces the Feststellung + the Gewerbeertrag). */
export function totalSonderbetriebsausgaben(elster: ElsterConfig): number {
    return round2((elster.adjustments?.sonderbetriebsausgaben ?? []).reduce((s, x) => s + x.betrag, 0));
}

/**
 * The Betriebsaufgabe Aufgabegewinn/-verlust from the config: the Anlageverzeichnis is
 * depreciated to the Aufgabe date (same AfA computation as the EÜR), then each asset's
 * Restbuchwert is compared to its configured gemeiner Wert. The GWG bought up to the
 * Aufgabe join at a Buchwert of 0. Returns null if no Betriebsaufgabe is configured.
 */
export function buildAufgabegewinn(elster: ElsterConfig, year: number): AufgabegewinnResult | null {
    const ba = elster.adjustments?.betriebsaufgabe;
    if (!ba) return null;
    const datum = ba.datum ?? elster.business_end_date ?? '';
    const afa = computeAfa(
        (elster.adjustments?.anlageverzeichnis ?? []).map(toAnlagegut),
        year,
        elster.business_end_date,
    );
    const gwg = (elster.adjustments?.gwg ?? [])
        .filter((g) => !datum || g.anschaffung <= datum)
        .map((g) => ({ id: g.id, bezeichnung: g.bezeichnung, restbuchwertEnde: 0 }));
    const gemeineWerte: Record<string, AufgabeAnsatz[]> = {};
    for (const g of ba.gemeine_werte) {
        (gemeineWerte[g.anlagegut_id] ??= []).push({
            gemeinerWert: g.gemeiner_wert,
            anteil: g.anteil,
            bezeichnung: g.bezeichnung,
            uebernehmer: g.uebernehmer,
            realteilung: g.realteilung,
        });
    }
    return computeAufgabegewinn(
        [
            ...afa.assets.map((a) => ({ id: a.id, bezeichnung: a.bezeichnung, restbuchwertEnde: a.restbuchwertEnde })),
            ...gwg,
        ],
        gemeineWerte,
        ba.aufgabekosten,
        datum,
    );
}

/**
 * Transaction-driven EÜR: sum the entity's accounts' transactions (default: the
 * account scope its manifest entry claims), categorising each from its linked
 * invoice document or by rule. The EUR amount comes from the transaction (so
 * foreign-currency invoices are handled), net/VAT from the document. When an ELSTER
 * config is passed, its non-cash year-end adjustments (AfA, Privatanteile) are folded in.
 */
export async function euerReportByTransactions(
    config: SyncConfig,
    year: number,
    options: { accountKeys?: string[]; detail?: boolean; elster?: ElsterConfig; noPaperless?: boolean } = {},
): Promise<EuerTxAggregate> {
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const cf = config.custom_field_ids;

    const scopeKeys = options.accountKeys?.length
        ? options.accountKeys
        : defaultAccountScope(
              loadManifest(),
              transactionsSummary().accounts.map((a) => a.accountKey),
              options.elster,
          );
    const sw = lapwatch('aggregate');
    const rawTxs = scopeKeys.length ? searchAccountKeys(scopeKeys, { from, to }) : [];
    sw.lap('search');
    // Resolve PayPal-routed charges to their real merchant (e.g. "…/PP.1555.PP" →
    // DeepSeek / YouTube Music) so the rules can classify by merchant, not the
    // opaque bank purpose. Report-time overlay only — the store is untouched.
    const txs = enrichWithPaypal(rawTxs, searchTransactions({ source: 'paypal' }).transactions);

    // An entity on the built-in DMS has no Paperless to ask: the call would throw without credentials.
    const docs = options.noPaperless ? [] : await fetchInvoiceDocsInPeriod(config, { from, to });
    const docByTxId = new Map<string, TxDocInfo>();
    for (const doc of docs) {
        const raw = getCustomFieldValue(doc, cf.qonto_transaction_id);
        if (raw == null || String(raw).trim() === '') continue;
        const category = getSelectFieldLabel(
            ACCOUNTING_CATEGORY_OPTIONS,
            config.select_field_options?.accounting_category,
            getCustomFieldValue(doc, cf.accounting_category),
        );
        if (!category) continue; // doc reconciled but not categorised → handled as no-doc
        const net = parseMonetaryValue(getCustomFieldValue(doc, cf.total_net));
        const vat = parseMonetaryValue(getCustomFieldValue(doc, cf.tax_amount));
        const rate = parseTaxRateValue(config.select_field_options?.tax_rate, getCustomFieldValue(doc, cf.tax_rate));
        // §13b signals from the invoice: reverse_charge flag, supplier country (option-id → ISO
        // code, or a raw 2–3 letter code), and sale type. Drive reverse-charge classification.
        const countryRaw = cf.supplier_country > 0 ? getCustomFieldValue(doc, cf.supplier_country) : null;
        const countryStr = countryRaw != null ? String(countryRaw).trim() : '';
        const supplierCountry =
            (selectOptionIdToLabel(config.select_field_options?.supplier_country, countryStr) ??
                (/^[A-Za-z]{2,3}$/.test(countryStr) ? countryStr : '')) ||
            undefined;
        const saleType =
            (getSelectFieldLabel(
                SALE_TYPE_OPTIONS,
                config.select_field_options?.sale_type,
                getCustomFieldValue(doc, cf.sale_type),
            ) as 'GOODS' | 'SERVICES' | null) ?? undefined;
        const info: TxDocInfo = {
            documentId: doc.id,
            category,
            netEur: net?.amount,
            vatEur: vat?.amount,
            taxRate: rate != null ? (rate > 1 ? rate / 100 : rate) : undefined,
            currency: net?.currency ?? (getCustomFieldValue(doc, cf.invoice_currency) as string) ?? 'EUR',
            reverseCharge: getCustomFieldValue(doc, cf.reverse_charge) === true,
            supplierCountry: supplierCountry ? supplierCountry.toUpperCase() : undefined,
            supplierVatId:
                cf.supplier_vat_id > 0
                    ? String(getCustomFieldValue(doc, cf.supplier_vat_id) ?? '').trim() || undefined
                    : undefined,
            saleType,
        };
        const txIds = String(raw)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        for (const [id, share] of apportionDocAcrossTransactions(info, txIds, txs)) {
            docByTxId.set(id, share);
        }
    }

    sw.lap('docs');
    const adjustments = options.elster ? buildEuerAdjustments(options.elster, year) : undefined;
    // Persisted MANUAL owner overrides (S2): loaded ONCE per build (not per-tx), scoped to the
    // year's tx ids. Empty on a fresh store / when nothing was reclassified → the aggregate is
    // byte-identical to the pre-override behaviour. A matching tx is booked under its override's
    // category with source='manual', winning over the linked document AND the rule chain.
    const overrides = loadManualOverrides(txs.map((t) => t.id));
    sw.lap('overrides');
    // Linked refunds (Idee 9): the original may be booked in an earlier year, so the label lookup
    // reads the whole scope — lazily, only when a link exists.
    let allById: Map<string, (typeof rawTxs)[number]> | undefined;
    const erstattungen = loadEuerErstattungen(
        txs.map((t) => t.id),
        (id) => (allById ??= new Map(searchAccountKeys(scopeKeys, {}).map((t) => [t.id, t]))).get(id),
    );
    // Scope the laufende EÜR to the business-active window (Betriebsaufgabe → mid-year end;
    // default = the full year). Post-Aufgabe / pre-start bookings land in coverage.outsidePeriod.
    sw.lap('erstattungen');
    const aufteil = loadAufteilungen(txs.map((t) => t.id));
    sw.lap('aufteilungen');
    const res = aggregateEuerByTransactions(txs, docByTxId, year, {
        detail: options.detail,
        adjustments,
        activeFrom: options.elster?.business_start_date,
        activeTo: options.elster?.business_end_date,
        nachtraeglichGbrAusgaben: options.elster?.adjustments?.nachtraeglich_gbr_ausgaben_gegenseiten,
        klassifizierung: buildTxClassifyRules(options.elster),
        doppelzahlungIds: doppelzahlungIds(options.elster),
        overrides,
        erstattungen,
        aufteilungen: aufteil,
    });
    sw.lap('aggregate');
    return res;
}

/**
 * Tx ids neutralised as durchlaufend: each confirmed double payment (the credit) AND its linked refund
 * (the debit that paid the customer back) — otherwise the refund would count as an expense.
 */
export function doppelzahlungIds(elster: ElsterConfig | undefined): Set<string> {
    const ids = new Set<string>();
    for (const d of elster?.adjustments?.doppelzahlungen ?? []) {
        ids.add(d.transaktion_id);
        if (d.rueckzahlung_transaktion_id) ids.add(d.rueckzahlung_transaktion_id);
    }
    return ids;
}

export interface EuerReportOptions {
    /** The accounts whose bookings the documents are checked against. */
    accountKeys?: string[];
}

/** Fetch documents + store transactions for the year and run the aggregate. */
export async function euerReport(
    config: SyncConfig,
    year: number,
    options: EuerReportOptions = {},
): Promise<EuerAggregate> {
    const from = `${year}-01-01`;
    const to = `${year}-12-31`;
    const docs = await fetchInvoiceDocsInPeriod(config, { from, to });
    const storeTxs = searchAccountKeys(options.accountKeys ?? [], { from, to });
    return aggregateEuer(docs, config, year, storeTxs);
}

export interface EuerKennzahl {
    kz: string;
    label: string;
    kind: 'income' | 'expense';
    amount: number;
}

/**
 * Collapse the per-category totals into the Anlage-EÜR Kennzahlen (one line per
 * Kennzahl). Net amounts for the P&L lines, plus the two VAT Kennzahlen.
 *
 * The kz values come from {@link SKR03_TO_EUER} and are BEST-EFFORT — verify
 * against the official Anlage-EÜR record description before filing.
 */
export function buildEuerKennzahlen(agg: {
    income: EuerCategoryTotal[];
    expenses: EuerCategoryTotal[];
    totals: { outputVat: number; inputVat: number };
}): EuerKennzahl[] {
    const byKz = new Map<string, EuerKennzahl>();
    const add = (rows: EuerCategoryTotal[]) => {
        for (const c of rows) {
            if (!c.kz) continue;
            const existing = byKz.get(c.kz);
            if (existing) existing.amount = Math.round((existing.amount + c.net) * 100) / 100;
            else byKz.set(c.kz, { kz: c.kz, label: c.bucket, kind: c.kind as 'income' | 'expense', amount: c.net });
        }
    };
    add(agg.income);
    add(agg.expenses);

    const rows = [...byKz.values()].sort((a, b) => a.kz.localeCompare(b.kz));
    // VAT Kennzahlen (Anlage EÜR Zeilen 16/55 — vereinnahmte USt / gezahlte Vorsteuer).
    if (agg.totals.outputVat > 0)
        rows.push({ kz: '140', label: 'Vereinnahmte Umsatzsteuer', kind: 'income', amount: agg.totals.outputVat });
    if (agg.totals.inputVat > 0)
        rows.push({ kz: '185', label: 'Gezahlte Vorsteuerbeträge', kind: 'expense', amount: agg.totals.inputVat });
    return rows;
}

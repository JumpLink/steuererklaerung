/**
 * Reads the receipts fetched from ELSTER: what a person sees of them, and what of it can go into the income
 * tax data of the year. The person decides about every value, see actions/prefilled-data.ts.
 *
 * Only the wage statement and the benefits are taken over, because only there one field means one field here.
 * An insurer reports contributions, refunds and subsidies month by month, so those are shown and stay the
 * person's to enter.
 */

import type { PrefilledReceipt } from '@steuererklaerung/store/model';
import { XMLParser } from 'fast-xml-parser';

import type { EstJahr } from '../config/schema/est.ts';
import { _, fmt } from '../lib/i18n.ts';
import { fmtDe, round2 } from '../lib/money.ts';
import { insuranceAmountLabel, receiptFieldLabel, receiptKindLabel } from './prefilled-label.ts';

type Node = Record<string, unknown>;

const parser = new XMLParser({ ignoreAttributes: true, removeNSPrefix: true, parseTagValue: false });

export interface ReceiptLine {
    label: string;
    value: string;
}

/** A receipt as it is shown. */
export interface ReceiptView {
    id: string;
    kind: string;
    title: string;
    /** Who reported it. */
    issuer: string | null;
    lines: ReceiptLine[];
}

const isNode = (value: unknown): value is Node => value !== null && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): unknown[] => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

/** Every node at a path, through repeated elements. */
function nodes(root: unknown, ...path: string[]): unknown[] {
    return path.reduce<unknown[]>((found, name) => found.flatMap((n) => (isNode(n) ? list(n[name]) : [])), [root]);
}

const texts = (root: unknown, ...path: string[]): string[] =>
    nodes(root, ...path).flatMap((n) => (typeof n === 'string' && n.trim() ? [n.trim()] : []));

function contentOf(receipt: Pick<PrefilledReceipt, 'xml' | 'kind'>): Node {
    const root = (parser.parse(receipt.xml) as Node)[receipt.kind];
    return isNode(root) ? root : {};
}

const AMOUNT = /^-?\d+\.\d{2}$/;

/** The sum of an amount over a receipt, null when it is not in there at all. */
function amount(root: unknown, ...path: string[]): number | null {
    const found = texts(root, ...path).filter((t) => AMOUNT.test(t));
    return found.length > 0 ? round2(found.reduce((sum, t) => sum + Number(t), 0)) : null;
}

// ---- what is shown ----

/** Who it is about: the person knows, and it is theirs. */
const PERSON = ['Allgemein', 'LeistungsEmpfaenger', 'BetroffenePerson', 'NatPerson', 'WeiterePerson', 'Ehegatte'];
/** The year is above the list, and the rest says nothing to a person. */
const TECHNICAL = (
    'Eingangsdatum EinwilligDat Jahr Meldejahr Zuflussjahr Waehrung Ordnungsmerkmal Anbieternummer ' +
    'InstitutsSchluessel BLZ BIC SozialversicherungsNr MitgliedsNr Konfession Ehegkonfession ' +
    'MerkmalGesBeiEinw MerkmalBeitragArt MerkmalBeiTrag'
).split(' ');
const ISSUERS = [
    ['ArbGName'],
    ['Leistung', 'LeistungsPflichtiger', 'Name'],
    ['Versicherung', 'Name'],
    ['Mitteilung', 'MitteilungsPflichtigerName'],
    ['Anbieter'],
    ['Institut', 'Name'],
    ['Behoerde', 'Name'],
    ['Verfasser'],
];
const HIDDEN = new Set([...PERSON, ...TECHNICAL, ...ISSUERS.map((path) => path.at(-1)!)]);

/** `20250131`, `202501` and `3101` as people write them; anything else as it is. */
function date(raw: string): string {
    if (/^\d{8}$/.test(raw)) return `${raw.slice(6)}.${raw.slice(4, 6)}.${raw.slice(0, 4)}`;
    if (/^\d{6}$/.test(raw)) return `${raw.slice(4)}.${raw.slice(0, 4)}`;
    if (/^\d{4}$/.test(raw)) return `${raw.slice(0, 2)}.${raw.slice(2)}.`;
    return raw;
}

const DATES = new Set(['Anfang', 'Beginn', 'Ende', 'GueltigAb', 'VonDat', 'BisDat', 'EndeSperrfrist']);
const euros = (value: number): string => `${fmtDe(value)} €`;

function shown(name: string, raw: string): string {
    if (AMOUNT.test(raw)) return euros(Number(raw));
    if (DATES.has(name)) return date(raw);
    if (raw === 'true') return _('Yes');
    if (raw === 'false') return _('No');
    return raw;
}

function linesOf(node: Node): ReceiptLine[] {
    return Object.entries(node).flatMap(([name, value]) =>
        HIDDEN.has(name)
            ? []
            : list(value).flatMap((v) => {
                  if (isNode(v)) return linesOf(v);
                  const raw = typeof v === 'string' ? v.trim() : '';
                  return raw ? [{ label: receiptFieldLabel(name), value: shown(name, raw) }] : [];
              }),
    );
}

const span = (from: string | undefined, to: string | undefined): string =>
    from && to ? ` (${date(from)}–${date(to)})` : '';

/** An insurer reports a list of amounts, each with its kind and its months. */
function insuranceLines(root: Node): ReceiptLine[] {
    const insured = texts(root, 'BetroffenerFall', 'BetroffenePerson', 'NatPerson', 'Vorname')[0];
    const contributions = nodes(root, 'Vertragsdaten', 'Beitragsdaten').flatMap((entry) => {
        const [value] = texts(entry, 'Betrag');
        if (!value || !AMOUNT.test(value)) return [];
        const months = span(texts(entry, 'Beginn')[0], texts(entry, 'Ende')[0]);
        return [
            { label: insuranceAmountLabel(texts(entry, 'BetragArt')[0] ?? ''), value: euros(Number(value)) + months },
        ];
    });
    return [...(insured ? [{ label: _('Insured person'), value: insured }] : []), ...contributions];
}

function benefitLines(root: Node): ReceiptLine[] {
    return nodes(root, 'Leistung').flatMap((entry) => {
        const value = amount(entry, 'Betrag');
        if (value === null) return [];
        return [{ label: texts(entry, 'Art')[0] ?? _('Benefit'), value: euros(value) }];
    });
}

const LINES: Record<string, (root: Node) => ReceiptLine[]> = { VaSt_KRV: insuranceLines, VaSt_LErsL: benefitLines };

export function viewReceipt(receipt: Pick<PrefilledReceipt, 'id' | 'kind' | 'xml'>): ReceiptView {
    const root = contentOf(receipt);
    const lines = (LINES[receipt.kind] ?? linesOf)(root);
    const issuers = ISSUERS.flatMap((path) => texts(root, ...path));
    return {
        id: receipt.id,
        kind: receipt.kind,
        title: receiptKindLabel(receipt.kind),
        issuer: [...new Set(issuers)].join(', ') || null,
        lines,
    };
}

// ---- what can be taken over ----

const VORSORGE_FIELDS = [
    'rv_arbeitnehmer',
    'rv_arbeitgeber_steuerfrei',
    'kv_basis',
    'pv_basis',
    'av_arbeitnehmer',
] as const;
const WAGE_FIELDS = ['bruttoarbeitslohn', 'steuerklasse', 'lohnsteuer', 'soli', 'kirchensteuer'] as const;
const BENEFIT_FIELDS = ['erhalten', 'zurueckgezahlt'] as const;

export const PREFILLED_FIELDS = [...WAGE_FIELDS, ...VORSORGE_FIELDS, ...BENEFIT_FIELDS] as const;
export type PrefilledField = (typeof PREFILLED_FIELDS)[number];
type Values = Partial<Record<PrefilledField, number>>;

/** A value for the income tax data of the year. */
export interface PrefilledProposal {
    field: PrefilledField;
    /** What is entered now, null when nothing is. */
    current: number | null;
    proposed: number;
}

export interface PrefilledProposals {
    /** Only what differs from the entry. */
    proposals: PrefilledProposal[];
    /** What the person has to enter or look at. */
    notes: string[];
}

/** Fields of a wage statement that stand somewhere else in the return, or change what the others mean. */
const NOT_TAKEN = (
    'VBez ErmStVBezMKalJahr ErmStBetrMKalJahr KurzArbGeld LeistungenProgVorbeh StFreiArbLohnDBA ' +
    'StFreiArbLohnATE ArbgAnteilBerufsVers ArbnAnteilBerufsVers StFreiPrKrankVers BeitrPrKrankVers ' +
    'StFreiArbgLeistg PauschArbgLeistg StFreiVerpfleg StFreiDopHaushalt EhegKiSteuer'
).split(' ');

const REASON = 'Besteuerungsgrund';

/** The tax class in force last in the year, over all wage statements. */
function taxClass(statements: readonly Node[]): number | null {
    const entries = statements
        .flatMap((s) => nodes(s, 'Besteuerungsmerkmal', 'ELStAM'))
        .map((e) => ({ since: texts(e, 'GueltigAb')[0] ?? '0101', value: texts(e, 'Steuerklasse', 'Klasse')[0] ?? '' }))
        // `TTMM` sorts by month first.
        .sort((a, b) => (a.since.slice(2) + a.since.slice(0, 2)).localeCompare(b.since.slice(2) + b.since.slice(0, 2)));
    const last = Number(entries.at(-1)?.value);
    return last >= 1 && last <= 6 ? last : null;
}

function wages(statements: readonly Node[]): { values: Values; notes: string[] } {
    if (statements.length === 0) return { values: {}, notes: [] };
    const classes = statements.flatMap((s) => texts(s, 'Besteuerungsmerkmal', 'ELStAM', 'Steuerklasse', 'Klasse'));
    if (classes.includes('6')) {
        return {
            values: {},
            notes: [
                _(
                    'A wage statement has tax class VI. It stands apart from the first one in the return, so please enter the wages by hand.',
                ),
            ],
        };
    }
    const sum = (name: string): number | null => {
        const found = statements.map((s) => amount(s, REASON, name)).filter((a) => a !== null);
        return found.length > 0 ? round2(found.reduce((a, b) => a + b, 0)) : null;
    };
    const notes: string[] = [];
    const values: Record<string, number | null> = {
        bruttoarbeitslohn: sum('BruttoArbLohn'),
        steuerklasse: taxClass(statements),
        lohnsteuer: sum('LSteuer'),
        soli: sum('Soli'),
        kirchensteuer: sum('ArbnKiSteuer'),
        rv_arbeitnehmer: sum('ArbnAnteilRenVers'),
        rv_arbeitgeber_steuerfrei: sum('ArbgAnteilRenVers'),
        kv_basis: sum('ArbnAnteilKrankVers'),
        pv_basis: sum('ArbnAnteilPflegVers'),
        av_arbeitnehmer: sum('ArbnAnteilArblVers'),
    };
    // With a tax-free subsidy the contributions are not what the person paid.
    if ((sum('StFreiGeKrankVers') ?? 0) !== 0 || (sum('StFreiGePflegVers') ?? 0) !== 0) {
        delete values.kv_basis;
        delete values.pv_basis;
        notes.push(
            _(
                'The employer paid a tax-free subsidy to the health insurance. Enter the contributions to health and nursing care insurance less the subsidy by hand.',
            ),
        );
    }
    const other = NOT_TAKEN.filter((name) => statements.some((s) => nodes(s, REASON, name).length > 0));
    if (other.length > 0) {
        notes.push(
            fmt(_('Also on the wage statement and not taken over: {fields}.'), {
                fields: other.map(receiptFieldLabel).join(', '),
            }),
        );
    }
    const usable = Object.entries(values).filter(([, v]) => v !== null && v >= 0);
    return { values: Object.fromEntries(usable), notes };
}

/** Benefits that raise the tax rate. A negative one was paid back. */
function benefits(certificates: readonly Node[]): Values {
    const amounts = certificates.flatMap((c) => nodes(c, 'Leistung')).flatMap((l) => amount(l, 'Betrag') ?? []);
    const sum = (sign: 1 | -1) => round2(amounts.filter((a) => a * sign > 0).reduce((s, a) => s + Math.abs(a), 0));
    return Object.fromEntries(Object.entries({ erhalten: sum(1), zurueckgezahlt: sum(-1) }).filter(([, v]) => v > 0));
}

function currentValue(year: EstJahr | undefined, field: PrefilledField): number | null {
    const entered: Values = { ...year, ...year?.vorsorge, ...year?.lohnersatz };
    return entered[field] ?? null;
}

/** What the receipts of a year say that the income tax data does not. */
export function proposePrefilled(
    receipts: readonly Pick<PrefilledReceipt, 'kind' | 'xml'>[],
    year: EstJahr | undefined,
): PrefilledProposals {
    const of = (kind: string) => receipts.filter((r) => r.kind === kind).map(contentOf);
    const { values: wageValues, notes } = wages(of('VaSt_LStB'));
    const values: Values = { ...wageValues, ...benefits(of('VaSt_LErsL')) };
    const proposals = PREFILLED_FIELDS.flatMap((field) => {
        const proposed = values[field];
        const current = currentValue(year, field);
        return proposed === undefined || proposed === (current ?? 0) ? [] : [{ field, current, proposed }];
    });
    const rest = [...new Set(receipts.map((r) => r.kind))].filter((k) => !['VaSt_LStB', 'VaSt_LErsL'].includes(k));
    if (rest.length > 0) {
        notes.push(
            fmt(_('Please enter by hand what you need of: {kinds}.'), { kinds: rest.map(receiptKindLabel).join(', ') }),
        );
    }
    return { proposals, notes };
}

/**
 * The proposals a person picked, as the change of the year they are saved with. A year needs its gross wages,
 * so without an entry they have to be among the picked ones.
 */
export function valuesFromProposals(
    proposals: readonly PrefilledProposal[],
    year: EstJahr | undefined,
): Partial<EstJahr> {
    const pick = (fields: readonly PrefilledField[]) =>
        Object.fromEntries(proposals.filter((p) => fields.includes(p.field)).map((p) => [p.field, p.proposed]));
    const patch: Record<string, unknown> = pick(WAGE_FIELDS);
    if (!year && patch.bruttoarbeitslohn === undefined) {
        throw new Error(_('There is no entry for this year yet. Enter the gross wages first, or take them over too.'));
    }
    const vorsorge = pick(VORSORGE_FIELDS);
    const lohnersatz = pick(BENEFIT_FIELDS);
    if (Object.keys(vorsorge).length > 0) patch.vorsorge = vorsorge;
    if (Object.keys(lohnersatz).length > 0) patch.lohnersatz = { ...year?.lohnersatz, ...lohnersatz };
    return patch as Partial<EstJahr>;
}

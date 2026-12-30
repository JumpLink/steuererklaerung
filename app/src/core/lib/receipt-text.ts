/**
 * Amount and date of a receipt, read out of its text without AI. The answer is a suggestion somebody takes over
 * or not: when the text gives no clear answer there is none, because a wrong amount costs more than a typed one.
 */

export interface Found<T> {
    value: T;
    /** The line of the receipt it stands in, so that a person sees where it comes from. */
    line: string;
}

export interface ReceiptSuggestion {
    /** What the receipt costs in total, tax included. */
    gross: Found<number> | null;
    /** YYYY-MM-DD */
    date: Found<string> | null;
}

/** "1.234,56" and "1 234,56" anywhere; "12.34" could be a day and a month, so it needs its currency. */
const AMOUNT =
    /(?<![\d.,])(\d{1,3}(?:[. ]\d{3})+,\d{2}|\d+,\d{2})(?![\d%]|[.,]\d| %)|(?<![\d.,])(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})(?=\s?(?:€|EUR\b))/g;

/** The surest words first: a "Summe" may be a sum of net amounts, a "Gesamtbetrag" is what is paid. */
const TOTALS = [
    /rechnungsbetrag|gesamtbetrag|endbetrag|zahlbetrag|gesamtsumme|brutto|zu zahlen|amount due|grand total/i,
    /\bsumme\b|\bgesamt\b|\btotal\b/i,
];
const NOT_THE_TOTAL =
    /netto|\bnet\b|zwischen|sub-?total|teilsumme|skonto|rabatt|anzahlung|abschlag|rückgeld|gegeben|trinkgeld|punkte|\bzzgl|exkl|excl|ohne (?:mwst|ust|mehrwert|umsatz)/i;
/** A line about the tax, unless it says that the tax is inside the amount. */
const TAX = /mwst|ust\b|mehrwertsteuer|umsatzsteuer|steuerbetrag|\bvat\b|\btax\b/i;
const TAX_INSIDE = /ink?l|enthalten|einschl|brutto/i;

const MONTHS = 'januar februar märz april mai juni juli august september oktober november dezember'.split(' ');
const DATES: readonly [RegExp, (parts: string[]) => [year: number, month: number, day: number]][] = [
    [/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4}|\d{2})(?!\d)/g, ([d, m, y]) => [fullYear(y), Number(m), Number(d)]],
    [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g, ([y, m, d]) => [Number(y), Number(m), Number(d)]],
    [
        new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s(${MONTHS.join('|')})\\s(\\d{4})(?!\\d)`, 'gi'),
        ([d, m, y]) => [Number(y), MONTHS.indexOf(m.toLowerCase()) + 1, Number(d)],
    ],
];
const DATE_OF_THE_RECEIPT = /rechnungsdatum|belegdatum|ausstellungsdatum|invoice date|date of issue|\bdatum\b|\bdate\b/i;
const OTHER_DATE =
    /liefer|leistung|fällig|zahlbar|zahlung|bestell|auftrag|geburt|gültig|zeitraum|druck|kunde seit|\bbis\b|due|delivery|order|period/i;

const fullYear = (year: string): number => (year.length === 2 ? 2000 + Number(year) : Number(year));

function amountsIn(line: string): number[] {
    return [...line.matchAll(AMOUNT)].map(([, german, english]) =>
        Number(german ? german.replace(/[. ]/g, '').replace(',', '.') : english.replace(/,/g, '')),
    );
}

function datesIn(line: string, today: string): string[] {
    const found: string[] = [];
    for (const [pattern, read] of DATES) {
        for (const [, ...parts] of line.matchAll(pattern)) {
            const [year, month, day] = read(parts);
            const date = new Date(Date.UTC(year, month - 1, day));
            const real = date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
            const iso = real ? date.toISOString().slice(0, 10) : '';
            if (iso >= '2000-01-01' && iso <= today) found.push(iso);
        }
    }
    return found;
}

/** The one value all hits agree on; two different ones are no answer. */
function agreed<T>(hits: readonly Found<T>[]): Found<T> | null {
    return new Set(hits.map(({ value }) => value)).size === 1 ? hits[0] : null;
}

function grossIn(lines: readonly string[]): Found<number> | null {
    for (const words of TOTALS) {
        const hits: Found<number>[] = [];
        lines.forEach((line, i) => {
            if (!words.test(line) || NOT_THE_TOTAL.test(line) || (TAX.test(line) && !TAX_INSIDE.test(line))) return;
            // In a table the amount can stand below its heading, then alone in its line.
            const below = lines[i + 1] ?? '';
            const from = amountsIn(line).length > 0 ? line : /\p{L}{4}/u.test(below) ? '' : below;
            const value = amountsIn(from).at(-1);
            if (value) hits.push({ value, line: from === line ? line : `${line} ${from}` });
        });
        if (hits.length > 0) return agreed(hits);
    }
    return null;
}

function dateIn(lines: readonly string[], today: string): Found<string> | null {
    const named: Found<string>[] = [];
    const any: Found<string>[] = [];
    lines.forEach((line, i) => {
        const other = OTHER_DATE.test(line);
        const label = DATE_OF_THE_RECEIPT.test(line) && !other;
        const here = datesIn(line, today);
        if (!other) any.push(...here.map((value) => ({ value, line })));
        if (!label) return;
        const below = lines[i + 1] ?? '';
        if (here.length > 0) named.push(...here.map((value) => ({ value, line })));
        else named.push(...datesIn(below, today).map((value) => ({ value, line: `${line} ${below}` })));
    });
    return agreed(named.length > 0 ? named : any);
}

export function suggestFromText(text: string, today: string): ReceiptSuggestion {
    const lines = text
        .split('\n')
        .map((line) => line.replace(/\s+/g, ' ').trim())
        .filter((line) => line !== '');
    return { gross: grossIn(lines), date: dateIn(lines, today) };
}

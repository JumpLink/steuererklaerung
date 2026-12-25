/**
 * What `toLocaleString` and its relatives were asked for, in the terms of Android's ICU. No Android in
 * here, so Node can test it against its own `Intl`.
 *
 * An option nobody translated is refused: the engine's own `toLocaleString` ignores what it does not
 * know, and that is how an amount reads `1234.5`.
 */

export interface NumberPlan {
  style: "decimal" | "currency" | "percent";
  currency?: string;
  minimumFractionDigits: number;
  maximumFractionDigits: number;
  useGrouping: boolean;
}

export type CollatorStrength = "base" | "accent" | "variant";

const NUMBER_OPTIONS = new Set(["style", "currency", "minimumFractionDigits", "maximumFractionDigits", "useGrouping"]);
const COLLATOR_OPTIONS = new Set(["numeric", "sensitivity"]);

function refuseUnknown(options: object, known: ReadonlySet<string>): void {
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && !known.has(key)) throw new RangeError(`The option ${key} is not supported on Android`);
  }
}

/** The digits as ECMA-402 fills them in: a bound that is given moves the default of the other one. */
export function numberPlan(options: Intl.NumberFormatOptions = {}): NumberPlan {
  refuseUnknown(options, NUMBER_OPTIONS);
  const style = options.style ?? "decimal";
  if (style !== "decimal" && style !== "currency" && style !== "percent") {
    throw new RangeError(`The style ${style} is not supported on Android`);
  }
  if (style === "currency" && options.currency !== "EUR") {
    throw new RangeError(`The currency ${options.currency} is not supported on Android`);
  }
  const defaultMin = style === "currency" ? 2 : 0;
  const defaultMax = style === "currency" ? 2 : style === "percent" ? 0 : 3;
  const { minimumFractionDigits: min, maximumFractionDigits: max } = options;
  if (min !== undefined && max !== undefined && min > max) throw new RangeError("minimumFractionDigits is too large");
  return {
    style,
    ...(style === "currency" ? { currency: options.currency } : {}),
    minimumFractionDigits: min ?? Math.min(defaultMin, max ?? defaultMin),
    maximumFractionDigits: max ?? Math.max(defaultMax, min ?? 0),
    useGrouping: options.useGrouping !== false,
  };
}

const DATE_FIELDS: Record<string, Record<string, string>> = {
  weekday: { short: "EEE", long: "EEEE", narrow: "EEEEE" },
  year: { numeric: "y", "2-digit": "yy" },
  month: { numeric: "M", "2-digit": "MM", short: "MMM", long: "MMMM", narrow: "MMMMM" },
  day: { numeric: "d", "2-digit": "dd" },
  hour: { numeric: "j", "2-digit": "jj" },
  minute: { numeric: "m", "2-digit": "mm" },
  second: { numeric: "s", "2-digit": "ss" },
};
const DATE_OPTIONS = new Set([...Object.keys(DATE_FIELDS), "timeZone"]);

export type DateParts = "date" | "time" | "all";

/** An ICU skeleton: which parts, in which form. The order and the signs between them are the locale's. */
export function dateSkeleton(options: Intl.DateTimeFormatOptions = {}, defaults: DateParts = "all"): string {
  refuseUnknown(options, DATE_OPTIONS);
  let asked = Object.entries(DATE_FIELDS).flatMap(([field, forms]) => {
    const form = (options as Record<string, string | undefined>)[field];
    if (form === undefined) return [];
    if (!forms[form]) throw new RangeError(`The ${field} form ${form} is not supported on Android`);
    return [{ field, skeleton: forms[form] }];
  });
  const isTime = (field: string) => field === "hour" || field === "minute" || field === "second";
  // `toLocaleDateString` adds the date where only a time was asked for, and the other way round.
  const missing =
    defaults === "all"
      ? asked.length === 0
      : !asked.some(({ field }) => (defaults === "time") === isTime(field));
  if (missing) {
    if (defaults !== "time") asked = [...asked, ...[..."yMd"].map((skeleton) => ({ field: "", skeleton }))];
    if (defaults !== "date") asked = [...asked, ...["j", "mm", "ss"].map((skeleton) => ({ field: "", skeleton }))];
  }
  return asked.map(({ skeleton }) => skeleton).join("");
}

export function collatorPlan(options: Intl.CollatorOptions = {}): { numeric: boolean; strength: CollatorStrength } {
  refuseUnknown(options, COLLATOR_OPTIONS);
  const strength = options.sensitivity ?? "variant";
  if (strength === "case") throw new RangeError("The sensitivity case is not supported on Android");
  return { numeric: options.numeric === true, strength };
}

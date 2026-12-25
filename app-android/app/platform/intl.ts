/**
 * Numbers, dates and sorting in the person's language. NativeScript's V8 is built without Unicode
 * data: there is no `Intl`, and `toLocaleString("de-DE")` ignores its arguments without an error.
 * Android has ICU itself, so the methods the shared code calls are answered from there.
 */
import {
  collatorPlan,
  dateSkeleton,
  numberPlan,
  type CollatorStrength,
  type DateParts,
} from "./intl-options";
import { compareLatin } from "./latin-order";

type Locales = string | readonly string[] | undefined;

const icu = android.icu;

function once<T>(cache: Map<string, T>, key: string, make: () => T): T {
  let value = cache.get(key);
  if (value === undefined) cache.set(key, (value = make()));
  return value;
}

/** Read once: a change of the language applies after a restart of the app. */
const defaultTag = icu.util.ULocale.getDefault().toLanguageTag();

function tagOf(locales: Locales): string {
  return (typeof locales === "string" ? locales : locales?.[0]) || defaultTag;
}

const localeOf = (tag: string): android.icu.util.ULocale => icu.util.ULocale.forLanguageTag(tag);

const numberFormats = new Map<string, android.icu.text.NumberFormat>();

function formatNumber(value: number, locales: Locales, options?: Intl.NumberFormatOptions): string {
  const plan = numberPlan(options);
  const tag = tagOf(locales);
  const format = once(numberFormats, `${tag} ${JSON.stringify(plan)}`, () => {
    const locale = localeOf(tag);
    const { NumberFormat } = icu.text;
    const made =
      plan.style === "currency"
        ? NumberFormat.getCurrencyInstance(locale)
        : plan.style === "percent"
          ? NumberFormat.getPercentInstance(locale)
          : NumberFormat.getInstance(locale);
    if (plan.currency) made.setCurrency(icu.util.Currency.getInstance(plan.currency));
    // Java's ICU rounds halves to the even digit, JavaScript rounds them away from zero.
    made.setRoundingMode(java.math.BigDecimal.ROUND_HALF_UP);
    made.setMinimumFractionDigits(plan.minimumFractionDigits);
    made.setMaximumFractionDigits(plan.maximumFractionDigits);
    made.setGroupingUsed(plan.useGrouping);
    return made;
  });
  // Without the cast NativeScript takes the overload for whole numbers, which knows no -0.
  return format.format(double(value));
}

const dateFormats = new Map<string, android.icu.text.DateFormat>();

function formatDate(date: Date, defaults: DateParts, locales: Locales, options?: Intl.DateTimeFormatOptions): string {
  if (Number.isNaN(date.getTime())) return "Invalid Date";
  const skeleton = dateSkeleton(options, defaults);
  const tag = tagOf(locales);
  const zone = options?.timeZone;
  const format = once(dateFormats, `${tag} ${skeleton} ${zone ?? ""}`, () =>
    icu.text.DateFormat.getInstanceForSkeleton(skeleton, localeOf(tag)),
  );
  // Set every time: the phone may have travelled since the format was made.
  format.setTimeZone(zone ? icu.util.TimeZone.getTimeZone(zone) : icu.util.TimeZone.getDefault());
  return format.format(new java.util.Date(long(date.getTime())));
}

const collators = new Map<string, android.icu.text.Collator>();

function strengthOf(strength: CollatorStrength): number {
  const { Collator } = icu.text;
  return { base: Collator.PRIMARY, accent: Collator.SECONDARY, variant: Collator.TERTIARY }[strength];
}

function compare(a: string, b: string, locales: Locales, options?: Intl.CollatorOptions): number {
  const plan = collatorPlan(options);
  const tag = tagOf(locales);
  if (!plan.numeric && plan.strength === "variant" && /^(de|en)\b/.test(tag)) {
    const known = compareLatin(a, b);
    if (known !== undefined) return known;
  }
  const collator = once(collators, `${tag} ${JSON.stringify(plan)}`, () => {
    const made = icu.text.Collator.getInstance(localeOf(tag));
    made.setStrength(strengthOf(plan.strength));
    made.setDecomposition(icu.text.Collator.CANONICAL_DECOMPOSITION);
    if (plan.numeric) (made as android.icu.text.RuleBasedCollator).setNumericCollation(true);
    return made;
  });
  return Math.sign(collator.compare(a, b));
}

function normalize(text: string, form = "NFC"): string {
  if (!["NFC", "NFD", "NFKC", "NFKD"].includes(form)) throw new RangeError(`Unknown normalization form ${form}`);
  if (/^[\x00-\x7f]*$/.test(text)) return text;
  return java.text.Normalizer.normalize(text, java.text.Normalizer.Form.valueOf(form));
}

function replace<T extends object>(prototype: T, methods: Partial<Record<keyof T, unknown>>): void {
  for (const [name, value] of Object.entries(methods)) {
    Object.defineProperty(prototype, name, { value, configurable: true, writable: true });
  }
}

replace(Number.prototype, {
  toLocaleString(this: number, locales?: Locales, options?: Intl.NumberFormatOptions) {
    return formatNumber(Number(this), locales, options);
  },
});
replace(Date.prototype, {
  toLocaleString(this: Date, locales?: Locales, options?: Intl.DateTimeFormatOptions) {
    return formatDate(this, "all", locales, options);
  },
  toLocaleDateString(this: Date, locales?: Locales, options?: Intl.DateTimeFormatOptions) {
    return formatDate(this, "date", locales, options);
  },
  toLocaleTimeString(this: Date, locales?: Locales, options?: Intl.DateTimeFormatOptions) {
    return formatDate(this, "time", locales, options);
  },
});
replace(String.prototype, {
  localeCompare(this: string, other: string, locales?: Locales, options?: Intl.CollatorOptions) {
    return compare(String(this), String(other), locales, options);
  },
  normalize(this: string, form?: string) {
    return normalize(String(this), form);
  },
});

/** What ELSTER's free-text fields take. */

/**
 * The ELSTER free-text character set "Standard_E_V2" (from the StringBaseCType pattern in
 * the E-schemas): ASCII 0x20–0x7e plus a Latin-1/-15 subset — NO middle dot (0xB7), NO
 * typographic dashes/quotes/ellipsis. ERiC rejects anything else with
 * "ZeichenNichtImZeichensatz" (verified against ERiC 43.4.6.0).
 */
const ELSTER_DISALLOWED_RE =
    // eslint-disable-next-line no-control-regex
    /[^\x20-\x7e¡-£¥§ª-¬®-³µ¹-»¿-ÿŒœŠšŸŽž€]/g;

/** Typographic characters we can transliterate losslessly instead of dropping. */
const ELSTER_TRANSLIT: Record<string, string> = {
    '·': '-', // · middle dot (our own tx-label separator)
    '‐': '-',
    '‑': '-',
    '–': '-', // – en dash
    '—': '-', // — em dash
    '‘': "'",
    '’': "'",
    '‚': "'",
    '“': '"',
    '”': '"',
    '„': '"',
    '…': '...',
    '•': '-',
};

const transliterate = (s: string): string =>
    s.replace(/[‐‑–—‘’‚“”„…•·]/g, (c) => ELSTER_TRANSLIT[c] ?? ' ');

/** Sanitise a free-text value to the ELSTER charset + cap it at the field's max length. */
export function freitext(s: string, max = 999): string {
    const clean = transliterate(s).replace(ELSTER_DISALLOWED_RE, ' ').replace(/\s+/g, ' ').trim();
    return clean.length > max ? clean.slice(0, max).trim() : clean;
}

/**
 * A text of several lines the way ELSTER takes it. Nothing is dropped or cut here: a letter to the tax
 * office must not lose a word unseen, see {@link untransmittable}.
 */
export function mehrzeilig(s: string): string {
    return transliterate(s).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
}

/** The characters ELSTER refuses in such a text, each once. */
export function untransmittable(s: string): string[] {
    return [...new Set(mehrzeilig(s).replace(/\n/g, '').match(ELSTER_DISALLOWED_RE) ?? [])];
}

/** The pages of the project site the app links to, in the language of the session. */

/** Where the support page lives, per language of the site (`de` or `en`). */
export function supportUrl(lang: SupportLang): string {
    return `https://jumplink.eu/steuererklaerung/${lang}/support/`;
}

export type SupportLang = 'de' | 'en';

/** A legal page of the project site, per language: the privacy statement or the legal notice. */
export function sitePageUrl(page: 'privacy' | 'legal-notice', lang: SupportLang): string {
    return `https://jumplink.eu/steuererklaerung/${lang}/${page}/`;
}

/**
 * `de` for a German session, `en` for everything else — the same rule `initLocale()` applies to the
 * catalogue, so the page matches the language of the dialog that links to it. `names` is
 * `GLib.get_language_names()`: the preferred one first (`de_DE.UTF-8`, `de_DE`, `de`, `C`).
 */
export function supportLang(names: readonly string[]): SupportLang {
    return names[0]?.toLowerCase().startsWith('de') ? 'de' : 'en';
}

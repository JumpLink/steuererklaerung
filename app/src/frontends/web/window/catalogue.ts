/**
 * The language of the web server and of the window it hands out: one catalogue for both, or half of a page
 * would be in another language. It is the language of the process (`LANGUAGE`, `LC_ALL`, `LC_MESSAGES`, `LANG`), as
 * for every program; a service unit sets `LANGUAGE=de`.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readMoCatalogue } from '@gjsify/adwaita-core';

import { setCoreTranslator } from '../../../core/lib/i18n.ts';
import { TEXT_DOMAIN } from '../../desktop/text-domain.ts';

/** The languages the environment asks for, the most wanted first: `de_DE.UTF-8` is `de_DE`, then `de`. */
export function wantedLanguages(env: Record<string, string | undefined>): string[] {
    const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG || '';
    const wanted = [...(env.LANGUAGE ?? '').split(':'), locale].map((name) => name.replace(/[.@].*$/, ''));
    return wanted.filter(Boolean).flatMap((name) => (name.includes('_') ? [name, name.split('_')[0]!] : [name]));
}

/** Beside the program, or where the package says. */
function localeDirs(env: Record<string, string | undefined>): string[] {
    const here = dirname(fileURLToPath(import.meta.url));
    return [env.GJSIFY_LOCALE_DIR, join(here, 'locale'), join(here, '..', 'locale')].filter((dir) => dir !== undefined);
}

/** The compiled catalogue for the first wanted language that has one; `null` for English and for none. */
export function findCatalogue(
    languages: readonly string[],
    dirs: readonly string[],
    exists: (path: string) => boolean = existsSync,
): string | null {
    for (const language of languages) {
        if (language === 'en' || language === 'C' || language === 'POSIX') return null;
        for (const dir of dirs) {
            const path = join(dir, language, 'LC_MESSAGES', `${TEXT_DOMAIN}.mo`);
            if (exists(path)) return path;
        }
    }
    return null;
}

/** Give the core the language of the process, and answer the catalogue for the page. */
export function speakTheLanguage(env: Record<string, string | undefined> = process.env): Uint8Array | null {
    const path = findCatalogue(wantedLanguages(env), localeDirs(env));
    if (!path) return null;
    const bytes = new Uint8Array(readFileSync(path));
    const catalogue = readMoCatalogue(bytes);
    setCoreTranslator({
        gettext: (msgid) => catalogue.text(msgid) ?? msgid,
        ngettext: (singular, plural, n) => catalogue.plural(singular, n) ?? (n === 1 ? singular : plural),
        pgettext: (context, msgid) => catalogue.text(msgid, context) ?? msgid,
    });
    return bytes;
}

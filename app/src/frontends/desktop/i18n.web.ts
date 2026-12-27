/**
 * Translation in a browser: the catalogue comes from the server, in the server's language, because part of
 * what the page shows was written there. Importing waits for it, so a module-level `_('…')` finds it too.
 */

import { addCatalogue } from '@gjsify/adwaita-web/gettext';
import Gettext from 'gettext';

import { TEXT_DOMAIN, _p } from './i18n-helpers.ts';
export { TEXT_DOMAIN, _p, _, _n, fmt } from './i18n-helpers.ts';

const answer = await fetch('/api/window/catalogue');
// Nothing to add when the server speaks English, the language of the source.
if (answer.status === 200) addCatalogue(TEXT_DOMAIN, new Uint8Array(await answer.arrayBuffer()));

export function initI18n(): undefined {
    Gettext.textdomain(TEXT_DOMAIN);
    // Browsers hyphenate and screen readers speak by it.
    document.documentElement.lang = uiLanguage();
}

export const catalogueDir = (): undefined => undefined;
export const uiLanguage = (): string => _p('language code', 'en');

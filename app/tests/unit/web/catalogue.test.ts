/** Which catalogue the web server and its window speak. */
import { describe, expect, it } from '@gjsify/unit';

import { findCatalogue, wantedLanguages } from '../../../src/frontends/web/window/catalogue.ts';

const only =
    (...paths: string[]) =>
    (path: string) =>
        paths.includes(path);
const GERMAN = '/app/locale/de/LC_MESSAGES/eu.jumplink.Steuererklaerung.mo';

export default async () => {
    await describe('the language of the web server', async () => {
        await it('is the one of the process', async () => {
            expect(wantedLanguages({ LANG: 'de_DE.UTF-8' })).toStrictEqual(['de_DE', 'de']);
            expect(wantedLanguages({ LANG: 'de_DE.UTF-8', LC_ALL: 'C.UTF-8' })).toStrictEqual(['C']);
            expect(wantedLanguages({ LANGUAGE: 'fr:de', LANG: 'en_US.UTF-8' })).toStrictEqual([
                'fr',
                'de',
                'en_US',
                'en',
            ]);
            expect(wantedLanguages({})).toStrictEqual([]);
        });

        await it('takes the first language with a catalogue', async () => {
            const dirs = ['/usr/share/locale', '/app/locale'];
            expect(findCatalogue(['fr', 'de_DE', 'de'], dirs, only(GERMAN))).toBe(GERMAN);
            expect(findCatalogue(['fr'], dirs, only(GERMAN))).toBe(null);
        });

        await it('stops at English, which is the source', async () => {
            expect(findCatalogue(['en_US', 'en', 'de'], ['/app/locale'], only(GERMAN))).toBe(null);
            expect(findCatalogue(['C', 'de'], ['/app/locale'], only(GERMAN))).toBe(null);
        });
    });
};

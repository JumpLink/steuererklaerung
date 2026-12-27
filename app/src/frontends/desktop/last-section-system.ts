/** The last open section in the settings of the system. */

import Gio from '@girs/gio-2.0';

import { APP_ID_NOW } from '../../core/build-profile.ts';
import { buildLastSections, parseLastSections, type LastSectionStore } from './last-section.ts';

/** The schema follows the build profile: `ship` rewrites it to `<id>.Devel` for the development build. */
export const SCHEMA_ID = APP_ID_NOW;
const KEY = 'last-sections';

/** Whether the compiled GSettings schema is present in the given (or default) source. */
export function schemaIsAvailable(
    source: Gio.SettingsSchemaSource | null = Gio.SettingsSchemaSource.get_default(),
): boolean {
    return source !== null && source.lookup(SCHEMA_ID, true) !== null;
}

/** A GSettings-backed store. Returns null when the schema is not installed/compiled. */
export function systemSectionStore(): LastSectionStore | null {
    // `new Gio.Settings({ schema_id })` aborts the process when the schema is missing, so we must
    // check the schema source first. The try/catch stays as a second line of defence.
    if (!schemaIsAvailable()) return null;
    let settings: Gio.Settings;
    try {
        settings = new Gio.Settings({ schema_id: SCHEMA_ID });
    } catch {
        return null;
    }
    return {
        getLastSection(entityId) {
            const values = settings.get_strv(KEY);
            return parseLastSections(values).get(entityId);
        },
        setLastSection(entityId, view) {
            const values = settings.get_strv(KEY);
            const map = parseLastSections(values);
            map.set(entityId, view);
            settings.set_strv(KEY, buildLastSections(map));
        },
    };
}

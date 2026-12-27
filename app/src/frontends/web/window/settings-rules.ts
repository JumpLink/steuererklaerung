/**
 * Which fields of a setting a browser may change ({@link WEB_SETTINGS}). A rule throws for everything it does not
 * know, so a new field stays closed until somebody decides about it.
 */

import { loadEntityDms } from '../../../core/config/index.ts';
import type { WebSetting } from './actions.ts';

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

function onlyThese(value: unknown, open: readonly string[]): Fields {
    if (!isFields(value)) throw new Error('The settings have the wrong form.');
    const closed = Object.keys(value).find((field) => !open.includes(field));
    if (closed !== undefined) throw new Error(`The field ${closed} can only be changed in the app itself.`);
    return value;
}

/** What the forms of the settings write into the sections; the raw sections hold more, up to keys and paths. */
const BUSINESS = ['adjustments', 'business_start_date', 'gewerbe'];
const ADJUSTMENTS = ['betriebsaufgabe', 'privatanteile', 'sonderbetriebsausgaben', 'vorsteuer_ohne_zahlung'];
const PERSON = ['abgabe_extern', 'veranlagung'];
const PERSON_YEAR = ['entlastung_alleinerziehende', 'lohnersatz', 'par35a_manuell', 'vorsorge', 'werbungskosten'];

const INVOICING = [
    'defaultClosing',
    'defaultClosingSie',
    'defaultHeader',
    'defaultHeaderSie',
    'defaultMailTemplate',
    'iban',
    'mailTemplates',
    'paymentTermsDays',
    'selfIssuer',
    'selfNumberPrefix',
    'type',
];

export const SETTINGS_RULES: Readonly<Record<WebSetting, (input: Fields) => void>> = {
    patch_entity_section: ({ section, jahr, patch }) => {
        if (section === 'est') {
            onlyThese(patch, jahr === undefined ? PERSON : PERSON_YEAR);
            return;
        }
        const { adjustments } = onlyThese(patch, BUSINESS);
        if (adjustments !== undefined) onlyThese(adjustments, ADJUSTMENTS);
    },

    // A stored token goes to the address beside it, and the built-in store deletes both.
    save_entity_dms: ({ entityId, update }) => {
        const { type, paperlessUrl } = onlyThese(update, ['type', 'paperlessUrl']);
        const stored = loadEntityDms(String(entityId));
        const access = stored.hasToken || stored.paperlessUrl !== null;
        if (
            (access && type !== stored.type) ||
            (paperlessUrl ?? null) !== (type === 'paperless' ? stored.paperlessUrl : null)
        )
            throw new Error('The access to Paperless can only be changed in the app itself.');
    },

    // Without `mail`: the server it names gets the password kept on this computer.
    save_entity_invoicing: ({ update }) => void onlyThese(update, INVOICING),
};

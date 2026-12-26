/** What the classification rules of an entity are called and explained as; pure, for every surface that edits them. */

import type { ElsterKlassifizierungRegel } from '../config/schema/elster.ts';
import { _ } from '../lib/i18n.ts';

/** The five plain needle lists, keyed as they appear in the manifest. */
export type NeedleList =
    | 'eigene_konten'
    | 'privat_gegenseiten'
    | 'gesellschafter_gegenseiten'
    | 'ksk_kennungen'
    | 'erloes_gegenseiten';

/**
 * Labels + one-line explanations, shared by every surface that edits these lists. A function, not a
 * constant: a module-level literal would be translated once at import, before the locale is known.
 */
export function needleListMeta(): Record<NeedleList, { title: string; description: string }> {
    return {
        eigene_konten: {
            title: _('Own accounts'),
            description: _(
                'Names of your own accounts and former company names — bookings there are transfers, not payments.',
            ),
        },
        privat_gegenseiten: {
            title: _('Private'),
            description: _(
                'Merchants and payment references that are private for you — they become a private withdrawal.',
            ),
        },
        gesellschafter_gegenseiten: {
            title: _('Partners'),
            description: _('Names of the partners — without an invoice number a capital movement, not an expense.'),
        },
        ksk_kennungen: {
            title: _('KSK identifiers'),
            description: _('Additional marks of a KSK membership, e.g. the membership number.'),
        },
        erloes_gegenseiten: {
            title: _('Customers (revenue)'),
            description: _('Customer names that mark an incoming payment as revenue.'),
        },
    };
}

/** Everything the rules editor shows for one entity, already normalised. */
export interface ClassificationRules {
    lists: Record<NeedleList, string[]>;
    aufwandRegeln: ElsterKlassifizierungRegel[];
}

/** The USt-VA of a year, quarter by quarter, and the file of one quarter for Mein ELSTER. */

import { ustvaAusBuchungenAktiv, ustvaJahrAusBuchungen } from '../actions/elster/ustva.ts';
import { vorsteuerKorrekturenDesJahres } from '../actions/erstattungen.ts';
import { aggregateUstvaYear, type UstvaAggregate, type UstvaYearQuarter } from '../elster/ustva-aggregate.ts';
import { buildUstvaPortalUpload } from '../elster/ustva-xml.ts';
import { DmsUnsupportedError } from '../lib/errors.ts';
import { _ } from '../lib/i18n.ts';
import type { EntityModel } from './workspace.ts';

/** All four quarters. Without an ELSTER config there is nothing to declare, so the list is empty. */
export async function loadUstvaYear(entity: EntityModel, year: number): Promise<UstvaYearQuarter[]> {
    if (!entity.elster) return [];
    // An entity that names the built-in DMS gets its USt-VA from the bookings, like its USt-Jahreserklärung.
    if (ustvaAusBuchungenAktiv(entity.id)) return ustvaJahrAusBuchungen(entity.elster, year);
    // Everything else reads receipts from Paperless, so an entity without it cannot produce one — and
    // used to learn that as a Paperless *config* error naming a CLI command, which sends the user to
    // configure a system they deliberately do not use.
    if (entity.dmsType !== 'paperless') {
        throw new DmsUnsupportedError(
            'USt-VA',
            entity.dmsType,
            _('The USt-VA is currently calculated from Paperless only; this entity uses the built-in DMS.'),
        );
    }
    return aggregateUstvaYear(entity.elster, year, vorsteuerKorrekturenDesJahres(entity.elster, year));
}

/** The import file of one quarter, from the figures the page shows: what is saved is what was read. */
export function ustvaQuarterXml(
    entity: EntityModel,
    year: number,
    quarter: number,
    aggregate: UstvaAggregate,
): { filename: string; bytes: Uint8Array } {
    if (!entity.elster) throw new Error(_('This entity has no ELSTER config.'));
    const { filename, bytes } = buildUstvaPortalUpload(aggregate, entity.elster, year, quarter);
    return { filename, bytes };
}

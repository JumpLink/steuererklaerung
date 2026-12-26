/** What the contacts page and the contact pickers read. */

import { contactDisplayName, type Contact } from '@steuererklaerung/store';
import { listEntityContacts } from '../actions/contacts.ts';
import { listOutgoingInvoices } from '../actions/recurring-invoices.ts';
import { openReceivablesByContact } from '../invoices/open-receivables.ts';

/** Every contact of an entity. */
export function loadContacts(entityId: string): Contact[] {
    return listEntityContacts(entityId);
}

/**
 * Σ open (unpaid/overdue) invoice total per contact id — the "N € offen" badge. Asks the invoicing
 * back-end, so a page shows its list first and this when it comes. Empty rather than an error when there
 * is no back-end or it does not answer: the badge simply is not there.
 */
export async function loadOpenReceivables(entityId: string): Promise<Map<string, number>> {
    try {
        const invoices = await listOutgoingInvoices({ entityId });
        const refs = listEntityContacts(entityId).map((c) => ({
            id: c.id,
            displayName: contactDisplayName(c),
            qontoClientId: c.links?.find((l) => l.system === 'qonto')?.externalId ?? null,
        }));
        return openReceivablesByContact(refs, invoices);
    } catch {
        return new Map();
    }
}

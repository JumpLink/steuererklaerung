/** Kontakte data — the contact master (customers, suppliers, correspondents): the pickers' choice and the writes. */

import type { ImportContactsResult } from '../../../core/actions/contacts.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { type Contact, contactDisplayName, type ContactInput } from '@steuererklaerung/store/model';

export type { Contact, ContactInput, ImportContactsResult };

/**
 * The customers among the contacts, for a picker, plus `alsoId` (a contact already in use that may
 * have lost its customer flag — dropping it from the list would re-point whatever uses it).
 */
export function customerChoices(contacts: readonly Contact[], alsoId?: string): Contact[] {
    return contacts
        .filter((c) => c.isCustomer || c.id === alsoId)
        .sort((a, b) => contactDisplayName(a).localeCompare(contactDisplayName(b), 'de'));
}

/** Create or update a contact (store write; fields omitted from `input` are preserved on update). */
export async function saveContact(input: ContactInput): Promise<Contact> {
    return (await runAction('save_contact', input, { origin: 'desktop' })) as Contact;
}

/** Delete a contact and its links, scoped to its owning entity. */
export async function removeContact(entityId: string, id: string): Promise<void> {
    await runAction('remove_contact', { entityId, id }, { origin: 'desktop' });
}

/** Pull + link contacts from the entity's connected back-ends (Qonto clients / Paperless correspondents). */
export async function importContacts(entityId: string): Promise<ImportContactsResult> {
    return (await runAction('import_contacts', { entityId }, { origin: 'desktop' })) as ImportContactsResult;
}

/** What the form of a recurring invoice needs before it can open. */

import type { Contact } from '@steuererklaerung/store';
import { listEntityContacts } from '../actions/contacts.ts';
import { listProjects } from '../actions/projects.ts';
import { issuerNameFor } from '../actions/recurring-invoices.ts';
import { listSchedules } from '../actions/recurring-schedules.ts';
import { loadEntityInvoicing, type MailTemplate, type Project } from '../config/index.ts';
import type { RecurringInvoice } from '../config/schema/recurring.ts';
import type { HeaderEntityDefaults } from '../invoices/header-template.ts';

export interface ScheduleForm {
    /** The schedule to edit as the manifest has it; null for a new one, or when it is gone. */
    schedule: RecurringInvoice | null;
    /** The ids in use, so that a new one does not take another's. */
    takenIds: string[];
    projects: Project[];
    contacts: Contact[];
    mailTemplates: MailTemplate[];
    /** The entity's texts and signature, for the preview of the letter. */
    letter: HeaderEntityDefaults;
}

/**
 * A schedule is read by its id and not taken from the dashboard: that one carries only what a reminder
 * needs, and saving it would write back whatever it left out.
 */
export function loadScheduleForm(entityId: string, scheduleId: string | null): ScheduleForm {
    const schedules = listSchedules(entityId);
    const invoicing = loadEntityInvoicing(entityId);
    return {
        schedule: schedules.find((s) => s.id === scheduleId) ?? null,
        takenIds: schedules.map((s) => s.id),
        projects: listProjects(entityId),
        contacts: listEntityContacts(entityId),
        mailTemplates: invoicing.mailTemplates,
        letter: {
            defaultHeader: invoicing.defaultHeader,
            defaultClosing: invoicing.defaultClosing,
            defaultHeaderSie: invoicing.defaultHeaderSie,
            defaultClosingSie: invoicing.defaultClosingSie,
            issuerName: issuerNameFor(entityId),
        },
    };
}

/** What the projects page reads: the projects, whose they are and which recurring invoices belong to them. */

import type { Contact } from '@steuererklaerung/store';
import { listEntityContacts } from '../actions/contacts.ts';
import { listProjects } from '../actions/projects.ts';
import { listSchedules } from '../actions/recurring-schedules.ts';
import { loadEntityInvoicing, type MailTemplate, type Project } from '../config/index.ts';

export interface ProjectsData {
    projects: Project[];
    contacts: Contact[];
    /** projectId → ids of the recurring invoices that belong to it. */
    schedulesByProject: Map<string, string[]>;
    /** The mail templates a project may choose from. */
    mailTemplates: MailTemplate[];
}

export function loadProjectsData(entityId: string): ProjectsData {
    const schedulesByProject = new Map<string, string[]>();
    for (const s of listSchedules(entityId)) {
        if (!s.projectId) continue;
        schedulesByProject.set(s.projectId, [...(schedulesByProject.get(s.projectId) ?? []), s.id]);
    }
    return {
        projects: listProjects(entityId),
        contacts: listEntityContacts(entityId),
        schedulesByProject,
        mailTemplates: loadEntityInvoicing(entityId).mailTemplates,
    };
}

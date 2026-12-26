/**
 * Projekte data — the per-entity customer projects of the manifest, plus the customer contacts and
 * the recurring invoices they are chosen from and attached to. Reads and writes go through the same
 * actions the CLI uses, so a rule such as "a contract may only join a project of its own customer"
 * is the schema's, not a second copy in a dialog.
 */

import { listEntityContacts } from '../../../core/actions/contacts.ts';
import { listProjects, type ProjectInput, type ProjectPatch } from '../../../core/actions/projects.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { listSchedules } from '../../../core/actions/recurring-schedules.ts';
import type { Project } from '../../../core/config/index.ts';
import type { Contact } from '@steuererklaerung/store';
import type { AppEntity } from '../entities.ts';
import { _ } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { appSession } from './session.ts';

export type { Project } from '../../../core/config/index.ts';
export type { Contact } from '@steuererklaerung/store';

export interface ProjectsData {
    projects: Project[];
    contacts: Contact[];
    /** projectId → ids of the recurring invoices that belong to it. */
    schedulesByProject: Map<string, string[]>;
}

/** Everything the Projekte view shows, in one synchronous read (manifest + store, no network). */
export function loadProjectsData(entityId: string): ProjectsData {
    const schedulesByProject = new Map<string, string[]>();
    for (const s of listSchedules(entityId)) {
        if (!s.projectId) continue;
        schedulesByProject.set(s.projectId, [...(schedulesByProject.get(s.projectId) ?? []), s.id]);
    }
    return { projects: listProjects(entityId), contacts: listEntityContacts(entityId), schedulesByProject };
}

/** The projects of one entity (for pickers). Empty for an entity without any. */
export function loadEntityProjects(entityId: string): Project[] {
    return listProjects(entityId);
}

export async function addProject(entityId: string, input: ProjectInput): Promise<Project> {
    return (await runAction('add_project', { entityId, input }, { origin: 'desktop' })) as Project;
}

export async function updateProject(entityId: string, id: string, patch: ProjectPatch): Promise<Project> {
    return (await runAction('update_project', { entityId, id, patch }, { origin: 'desktop' })) as Project;
}

/** Refused by the action while a recurring invoice still belongs to the project. */
export async function removeProject(entityId: string, id: string): Promise<void> {
    await runAction('remove_project', { entityId, id }, { origin: 'desktop' });
}

/**
 * Take the person's project decision away from bookings (or one part of a split one). Answers with what
 * applies to the first of them now, to be shown: a rule may still assign a project.
 */
export async function takeProjectBack(
    entity: AppEntity,
    year: number,
    transactionIds: string[],
    partNumber?: number,
): Promise<string> {
    // Asked before the write: afterwards nobody knows which decision was there.
    const [first] = await reads.projektDanach(entity, year, transactionIds, partNumber).catch(() => []);
    await runAction(
        'unassign_project',
        { entityId: entity.id, year, transactionIds, partNumber },
        { origin: 'desktop', context: { extra: { session: appSession() } } },
    );
    return first?.danach ?? _('Assignment taken back');
}

/**
 * Projekte data — the writes to the customer projects of an entity. They go through the same actions the
 * CLI uses, so a rule such as "a contract may only join a project of its own customer" is the schema's,
 * not a second copy in a dialog.
 */

import type { ProjectInput, ProjectPatch } from '../../../core/actions/projects.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { Project } from '../../../core/config/index.ts';
import type { AppEntity } from '../entities.ts';
import { _ } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { appSession } from './session.ts';

export type { Project } from '../../../core/config/index.ts';
export type { Contact } from '@steuererklaerung/store/model';
export type { ProjectsData } from '../../../core/presenters/projekte.ts';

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

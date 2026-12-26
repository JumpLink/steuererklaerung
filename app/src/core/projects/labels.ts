/**
 * Which project a label, an entry or a customer means. Pure: the caller brings the projects, so a view
 * answers it from the page it already loaded.
 */

import type { Project } from '../config/index.ts';
import { _, fmt } from '../lib/i18n.ts';

/** Lower-case, letters and digits only (umlauts kept), blanks collapsed — the form labels are compared in. */
export function normalizeLabel(s: string): string {
    return s
        .toLowerCase()
        .replace(/[^a-z0-9äöüß]+/g, ' ')
        .trim();
}

/**
 * Match a free-text label (a time entry's `project`) to one project by name.
 *
 * Deliberately conservative, like `matchProjectToContact`: a normalised name that is EQUAL wins;
 * otherwise a substring match in either direction counts, but only when exactly ONE project
 * matches. An ambiguous label stays unmatched rather than putting hours on the wrong project.
 * `contactId` narrows the candidates to one customer's projects.
 */
export function matchProjectByName(
    label: string,
    projects: readonly Project[],
    contactId?: string | null,
): Project | null {
    const wanted = normalizeLabel(label);
    if (!wanted) return null;
    const candidates = contactId ? projects.filter((p) => p.contactId === contactId) : projects;
    const exact = candidates.filter((p) => normalizeLabel(p.name) === wanted);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return null;
    const hits = candidates.filter((p) => {
        const name = normalizeLabel(p.name);
        return name !== '' && (name.includes(wanted) || wanted.includes(name));
    });
    return hits.length === 1 ? hits[0] : null;
}

/** What a time entry stores about its project: the label, the manifest project's id and its customer. */
export interface TimeProjectTarget {
    project: string;
    projectId: string | null;
    contactId: string | null;
}

/**
 * Resolve a project argument (id or name) to what an entry stores.
 *
 * A hit sets the project id, takes the project's name as the label (so one project is one line on an
 * invoice) and its customer as the contact. A free label stays a label. A `contact` that contradicts
 * the project's customer is refused: hours on the wrong customer's invoice are the mistake this link
 * exists to prevent.
 */
export function projectTarget(label: string, projects: readonly Project[], contact?: string | null): TimeProjectTarget {
    const hit = projects.find((p) => p.id === label) ?? matchProjectByName(label, projects, contact);
    if (!hit) return { project: label, projectId: null, contactId: contact ?? null };
    if (contact && contact !== hit.contactId) {
        throw new Error(
            fmt(_('Project “{project}” belongs to contact {owner}, not to {contact}.'), {
                project: hit.name,
                owner: hit.contactId,
                contact,
            }),
        );
    }
    return { project: hit.name, projectId: hit.id, contactId: hit.contactId };
}

/** The projects an entry of this customer may be put on; all of them while the customer is unknown. */
export function projectsForContact(projects: readonly Project[], contactId?: string | null): Project[] {
    return contactId ? projects.filter((p) => p.contactId === contactId) : [...projects];
}

/**
 * The name to show for an entry or a summary row: the manifest project's current name when its id
 * resolves, otherwise the stored label (also for a `projectId` whose project has since been deleted).
 */
export function timeProjectLabel(
    row: { project: string; projectId: string | null },
    projects: readonly Project[],
): string {
    return (row.projectId ? projects.find((p) => p.id === row.projectId)?.name : undefined) ?? row.project;
}

/**
 * The project to PRESELECT for a customer: the only project that customer has. Never silent — a surface
 * shows it as the proposal and the person confirms. Zero or several projects: no proposal.
 */
export function vorschlagProjekt(
    projects: readonly Pick<Project, 'id' | 'contactId'>[],
    contactId: string | null | undefined,
): string | null {
    if (!contactId) return null;
    const own = projects.filter((p) => p.contactId === contactId);
    return own.length === 1 ? own[0].id : null;
}

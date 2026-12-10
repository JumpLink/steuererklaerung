/**
 * Zeiten data — the tracker's view model, read straight from the store via the same core actions
 * the CLI uses. Store-only and synchronous; entity-scoped, not year-scoped (a running timer and
 * "what is still unbilled" are not questions about a tax year).
 *
 * Single import surface for the view, like data/contacts.ts.
 */

import {
    currentTracking,
    customerContacts,
    listTime,
    projectsForContact,
    resolveTimeProject,
    timeProjectLabel,
    timeSummary,
} from '../../../core/actions/time.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { listProjects } from '../../../core/actions/projects.ts';
import type { Project } from '../../../core/config/index.ts';
import { contactDisplayName } from '@steuererklaerung/store';
import type { Contact, TimeEntry, TimeEntryInput, TimeSummaryRow } from '@steuererklaerung/store';
import type { StartTimeInput } from '../../../core/actions/time.ts';

export type { TimeEntry, TimeSummaryRow } from '@steuererklaerung/store';
export { formatDuration, toHours } from '../../../core/actions/time.ts';
export { createInvoiceFromTime } from '../../../core/actions/time-invoice.ts';
export { buildTimeDays, type TimeDay, type TimeListRow } from '../../../core/presenters/zeiten.ts';

/** Everything the Zeiten view needs in one read. */
export interface TimeViewModel {
    running: TimeEntry | null;
    /** Recent entries, newest first — the day list. */
    recent: TimeEntry[];
    /** Unbilled totals per project, longest first. */
    unbilled: TimeSummaryRow[];
    /** Customers, for the project→customer picker. */
    customers: Contact[];
    /** contactId → display name. */
    names: Map<string, string>;
    /** The entity's manifest projects, for the picker and for resolving an entry's project name. */
    projectList: Project[];
    /** Project labels already used, for the entry completion. */
    projects: string[];
}

/** How far back the day list reaches. Enough to cover a normal billing cycle without paging. */
const RECENT_DAYS = 60;

export function loadTimeView(entityId: string): TimeViewModel {
    const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
    const recent = listTime({ entityId, from: since });
    const customers = customerContacts(entityId);
    const names = new Map<string, string>();
    for (const c of customers) names.set(c.id, contactDisplayName(c));
    // Projects come from ALL entries, not just the recent window — an engagement worked on
    // months ago should still autocomplete.
    const projects = [...new Set(listTime({ entityId }).map((e) => e.project))].sort((a, b) =>
        a.localeCompare(b, 'de'),
    );
    return {
        running: currentTracking(entityId),
        recent,
        unbilled: timeSummary({ entityId, unbilled: true, billable: true }),
        customers,
        names,
        projectList: listProjects(entityId),
        projects,
    };
}

export { projectsForContact, resolveTimeProject, timeProjectLabel };

/** Start the timer. The write goes through the command layer. */
export async function startTracking(input: StartTimeInput): Promise<TimeEntry> {
    return (await runAction('start_tracking', input, { origin: 'desktop' })) as TimeEntry;
}

/** Stop the timer. The write goes through the command layer. */
export async function stopTracking(entityId: string, id?: string, endedAt?: string): Promise<TimeEntry> {
    return (await runAction('stop_tracking', { entityId, id, endedAt }, { origin: 'desktop' })) as TimeEntry;
}

/** One new time entry. The write goes through the command layer. */
export async function addTimeEntry(input: TimeEntryInput): Promise<TimeEntry> {
    return (await runAction('add_time_entry', input, { origin: 'desktop' })) as TimeEntry;
}

/** One time entry's patch. The write goes through the command layer. */
export async function updateTimeEntry(input: TimeEntryInput & { id: string }): Promise<TimeEntry> {
    return (await runAction('update_time_entry', input, { origin: 'desktop' })) as TimeEntry;
}

/** The removal of one time entry. The write goes through the command layer. */
export async function removeTimeEntry(id: string): Promise<void> {
    await runAction('remove_time_entry', { id }, { origin: 'desktop' });
}

/** The assignment of a time entry to a manifest project. The write goes through the command layer. */
export async function assignTimeProject(id: string, projectId: string | null): Promise<TimeEntry> {
    return (await runAction('assign_time_project', { id, projectId }, { origin: 'desktop' })) as TimeEntry;
}

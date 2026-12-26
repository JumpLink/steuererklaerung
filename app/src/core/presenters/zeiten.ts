/**
 * What the time tracking page reads: the running timer, the entries of the last weeks, what is still
 * unbilled per project, and whom and what an entry can belong to. `core/time/days.ts` makes the day list
 * of it.
 */

import { contactDisplayName, type TimeEntry, type TimeSummaryRow } from '@steuererklaerung/store';
import { listProjects } from '../actions/projects.ts';
import { currentTracking, customerContacts, listTime, timeSummary } from '../actions/time.ts';
import type { Project } from '../config/index.ts';

export interface TimeViewModel {
    running: TimeEntry | null;
    /** Recent entries, newest first — the day list. */
    recent: TimeEntry[];
    /** Unbilled totals per project, longest first. */
    unbilled: TimeSummaryRow[];
    /** contactId → display name, of the customers. */
    names: Map<string, string>;
    /** The entity's manifest projects, for the picker and for resolving an entry's project name. */
    projectList: Project[];
}

/** How far back the day list reaches. Enough to cover a normal billing cycle without paging. */
const RECENT_DAYS = 60;

/** Entity-scoped, not year-scoped: "what is still unbilled" is not a question about a tax year. */
export function loadTimeView(entityId: string): TimeViewModel {
    const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
    return {
        running: currentTracking(entityId),
        recent: listTime({ entityId, from: since }),
        unbilled: timeSummary({ entityId, unbilled: true, billable: true }),
        names: new Map(customerContacts(entityId).map((c) => [c.id, contactDisplayName(c)])),
        projectList: listProjects(entityId),
    };
}

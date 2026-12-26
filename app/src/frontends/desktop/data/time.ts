/** Zeiten data — the writes of the tracker. They go through the command layer, like the CLI's. */

import type { StartTimeInput } from '../../../core/actions/time.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { TimeEntry } from '@steuererklaerung/store/model';

/** Start the timer. */
export async function startTracking(input: StartTimeInput): Promise<TimeEntry> {
    return (await runAction('start_tracking', input, { origin: 'desktop' })) as TimeEntry;
}

/** Stop the timer. */
export async function stopTracking(entityId: string, id?: string, endedAt?: string): Promise<TimeEntry> {
    return (await runAction('stop_tracking', { entityId, id, endedAt }, { origin: 'desktop' })) as TimeEntry;
}

/** The removal of one time entry. */
export async function removeTimeEntry(id: string): Promise<void> {
    await runAction('remove_time_entry', { id }, { origin: 'desktop' });
}

/** The assignment of a time entry to a manifest project. */
export async function assignTimeProject(id: string, projectId: string | null): Promise<TimeEntry> {
    return (await runAction('assign_time_project', { id, projectId }, { origin: 'desktop' })) as TimeEntry;
}

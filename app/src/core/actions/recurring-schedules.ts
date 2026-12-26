/**
 * Creating, editing and retiring a recurring-invoice schedule — the writer half of a feature that
 * only ever had a reader.
 *
 * The dashboard reminds, and `createRecurringInvoiceDraft` issues the next invoice. But a schedule
 * itself could only be written by editing the manifest by hand, which means the one recurring
 * revenue an app like this exists to not forget was configurable only in a text editor. Every
 * surface could USE a schedule; none could make one.
 */

import { loadRecurringInvoices, saveRecurringInvoices } from '../config/index.ts';
import type { RecurringInvoice } from '../config/schema/recurring.ts';
import { _, fmt } from '../lib/i18n.ts';

/** Every schedule of an entity, in manifest order. */
export function listSchedules(entityId: string): RecurringInvoice[] {
    return loadRecurringInvoices().filter((r) => r.entityId === entityId);
}

/**
 * Insert or replace one schedule.
 *
 * Matched by id: an edit keeps its place in the list, so the manifest diff of a changed price is
 * the changed price and not a reordering of everything.
 */
export function saveSchedule(schedule: RecurringInvoice): RecurringInvoice {
    const all = loadRecurringInvoices();
    const index = all.findIndex((r) => r.id === schedule.id && r.entityId === schedule.entityId);
    // `lastInvoice` belongs to invoice creation and the background reconcile, never to the edit form:
    // a dialog opened before a sync holds a stale copy and would write the old number back.
    const stored = index >= 0 ? all[index].lastInvoice : undefined;
    const next = stored ? { ...schedule, lastInvoice: stored } : schedule;
    if (index >= 0) all[index] = next;
    else all.push(next);
    saveRecurringInvoices(all);
    return next;
}

/**
 * Set a schedule's status.
 *
 * `cancelled` rather than deletion is the default retirement: the schedule records what was billed
 * (`lastInvoice`) and why, and an issued invoice whose schedule vanished is a figure nobody can
 * explain later. {@link removeSchedule} exists for the case of a schedule created by mistake.
 */
export function setScheduleStatus(
    entityId: string,
    id: string,
    status: 'active' | 'paused' | 'cancelled',
): RecurringInvoice {
    const all = loadRecurringInvoices();
    const found = all.find((r) => r.id === id && r.entityId === entityId);
    if (!found) throw new Error(fmt(_('No recurring item “{id}” for {entity}.'), { id, entity: entityId }));
    found.status = status;
    saveRecurringInvoices(all);
    return found;
}

/** Delete a schedule outright — for one created by mistake; retiring one is a status change. */
export function removeSchedule(entityId: string, id: string): void {
    const all = loadRecurringInvoices();
    const rest = all.filter((r) => !(r.id === id && r.entityId === entityId));
    if (rest.length === all.length) {
        throw new Error(fmt(_('No recurring item “{id}” for {entity}.'), { id, entity: entityId }));
    }
    saveRecurringInvoices(rest);
}

/**
 * The draft of an outgoing invoice, with the project's open hours (issue #304, step 2c, PR 5).
 *
 * The same {@link saveOutgoingInvoiceDraft} the CLI's `invoices self create` calls, plus two
 * conveniences — the draft may be ASSIGNED to a project, and the project's open time entries may
 * be appended as lines.
 *
 * The hourly rate is asked of the person, never guessed: without it the time lines cannot be
 * priced. The time entries are RESERVED by the draft and billed only when the invoice is
 * finalized.
 */

import { getProject } from '../projects.ts';
import { buildProjectTimeDraft } from '../time-invoice.ts';
import { saveOutgoingInvoiceDraft } from '../outgoing-invoices.ts';
import type { CreateInvoiceInput, OutgoingInvoiceDraft } from '../../invoices/provider.ts';

/** How the open hours of a project become lines of the draft. */
export type TimeGrouping = 'task' | 'gesamt';

/** The open hours of a project that are appended to the draft as lines. */
export interface WithTime {
    /** The net hourly rate — asked of the person, never guessed. */
    hourlyRate: number;
    /** The VAT rate as a fraction, e.g. 0.19. */
    vatRate: number;
    /** One line per task (default) or one total. */
    grouping?: TimeGrouping;
    /** Only these open entries (default: all open ones). */
    entryIds?: readonly string[];
}

export interface CreateDraftOptions {
    /** The draft to change; a new one without it. */
    id?: string;
    /** Assign the invoice to this project; null clears the assignment, undefined leaves it. */
    projectId?: string | null;
    /** The open time entries behind the lines the input already has: the draft reserves them. */
    timeEntryIds?: readonly string[];
    /** Append the open hours of `projectId` as lines. */
    withTime?: WithTime;
    /** The manifest file to write to. */
    path?: string;
}

/**
 * Create or change a DRAFT invoice — never sends one — optionally assigned to a project and with
 * the project's open hours appended as lines.
 *
 * `withTime` needs `projectId`: the hours belong to a project.
 */
export async function createOutgoingInvoiceDraft(
    entityId: string,
    input: CreateInvoiceInput,
    opts: CreateDraftOptions = {},
): Promise<OutgoingInvoiceDraft> {
    const { id, projectId, timeEntryIds, withTime, path } = opts;
    if (!withTime) {
        return saveOutgoingInvoiceDraft(entityId, input, id, path, { projectId, timeEntryIds });
    }
    if (!projectId) throw new Error('withTime braucht projectId.');
    if (timeEntryIds) throw new Error('withTime und timeEntryIds schließen sich aus.');
    const time = buildProjectTimeDraft(entityId, getProject(entityId, projectId), {
        grouping: withTime.grouping ?? 'task',
        hourlyRate: withTime.hourlyRate,
        vatRate: withTime.vatRate,
        entryIds: withTime.entryIds,
    });
    return saveOutgoingInvoiceDraft(
        entityId,
        {
            ...input,
            items: [...input.items, ...time.items],
            performanceStart: input.performanceStart ?? time.performanceStart,
            performanceEnd: input.performanceEnd ?? time.performanceEnd,
        },
        id,
        path,
        { projectId, timeEntryIds: time.entryIds },
    );
}

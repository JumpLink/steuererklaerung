/**
 * The project assignment of an invoice, seen from the agent (issue #304, step 2c, PR 5).
 *
 * One read and one write over the ledger's `invoice_projects`. A direct assignment wins over
 * the link derived from the billed hours.
 */

import { clearRechnungProjekt, getRechnungProjekt, setRechnungProjekt } from '../rechnung-projekt.ts';

export interface InvoiceProjectAssignment {
    /** The invoice the assignment belongs to. */
    id: string;
    /** The project the invoice is assigned to, or null when it is not assigned. */
    projectId: string | null;
    /** Whether the assignment changed. */
    changed: boolean;
}

/** The project an invoice is directly assigned to, or null. READ-ONLY. */
export function getInvoiceProjectFor(entityId: string, invoiceId: string): InvoiceProjectAssignment {
    return { id: invoiceId, projectId: getRechnungProjekt(entityId, invoiceId), changed: false };
}

/**
 * Assign an invoice to a project — or take the assignment back when `projectId` is omitted.
 *
 * A direct assignment wins over the link derived from the billed hours. The decision lives in the
 * local ledger and is undoable.
 */
export function assignInvoiceProject(
    entityId: string,
    invoiceId: string,
    projectId?: string,
    decidedBy?: string | null,
): InvoiceProjectAssignment {
    if (!projectId) {
        return { id: invoiceId, projectId: null, changed: clearRechnungProjekt(entityId, invoiceId, decidedBy) };
    }
    return {
        id: invoiceId,
        projectId,
        changed: setRechnungProjekt(entityId, invoiceId, projectId, decidedBy) === 'assigned',
    };
}

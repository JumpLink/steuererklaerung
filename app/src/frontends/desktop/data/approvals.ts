/**
 * What the assistant asks the person for: the requests waiting in the queue, and doing what they said yes to. The
 * PIN of a submission and the TAN of the bank are used here and stay out of every action and its journal.
 */

import Gio from '@girs/gio-2.0';

import { approvalSignalPath, pendingApprovals } from '../../../core/actions/assistant/approvals.ts';
import { executeBankRequest } from '../../../core/actions/assistant/bank-request.ts';
import { completeSubmissionApproval } from '../../../core/actions/assistant/submission-request.ts';
import { resolveEntityElster } from '../../../core/config/accessors.ts';

export { completeSubmissionApproval, executeBankRequest, pendingApprovals };

/** Call back for every new request; the result ends it. The assistant's own process touches the watched file. */
export function watchApprovals(onRequest: () => void): () => void {
    try {
        const monitor = Gio.File.new_for_path(approvalSignalPath()).monitor_file(Gio.FileMonitorFlags.NONE, null);
        monitor.connect('changed', onRequest);
        return () => monitor.cancel();
    } catch (err) {
        console.error(`[approvals] not watching: ${err instanceof Error ? err.message : err}`);
        return () => undefined;
    }
}

export function keystoreOf(entityId: string): string | undefined {
    return resolveEntityElster(entityId)?.keystore_path;
}

/**
 * What went wrong in a job over many documents. The job goes on with the next one, so the reason has
 * to travel in the answer: the log is not where the person looks.
 */

export interface DocumentFailure {
    documentId: number;
    reason: string;
}

export interface WithFailures {
    /** The number of {@link failures}. */
    errors: number;
    failures: DocumentFailure[];
}

export function recordFailure(result: WithFailures, documentId: number, err: unknown): void {
    result.errors += 1;
    result.failures.push({ documentId, reason: err instanceof Error ? err.message : String(err) });
}

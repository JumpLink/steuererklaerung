/**
 * Deferred work for route handlers. An outbound `fetch` deadlocks inside a running handler of the GJS
 * libsoup server, so whatever may reach a remote service starts on the next tick and the client polls.
 */

export type JobState<T> = { status: 'running' } | { status: 'done'; result: T } | { status: 'error'; error: string };

export class JobBoard {
    #jobs = new Map<string, JobState<unknown>>();
    #next = 0;

    /** Start the work after this handler returned; the id is what the client polls with. */
    start(work: () => Promise<unknown>): { jobId: string } {
        const jobId = `job-${++this.#next}`;
        this.#jobs.set(jobId, { status: 'running' });
        setTimeout(() => {
            void work().then(
                (result) => this.#jobs.set(jobId, { status: 'done', result }),
                (err: unknown) =>
                    this.#jobs.set(jobId, { status: 'error', error: err instanceof Error ? err.message : String(err) }),
            );
        }, 0);
        return { jobId };
    }

    /** The job's state, or null when it is unknown. A finished one is handed out once and forgotten. */
    take(jobId: string): JobState<unknown> | null {
        const job = this.#jobs.get(jobId);
        if (!job) return null;
        if (job.status !== 'running') this.#jobs.delete(jobId);
        return job;
    }
}

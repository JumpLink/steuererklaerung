/**
 * The process-wide read client and the page loads the views call.
 *
 * Views use {@link reads} instead of the presenters directly: the work happens in the read worker, the
 * main thread only awaits the plain result.
 */

import type { Reply } from '../worker/reply.ts';
import { ReadClient } from './client.ts';
import { workerChannel } from './channel.ts';
import type { Reads } from './protocol.ts';

type Ask = (...args: unknown[]) => Promise<Reply<unknown>>;

let client: ReadClient | undefined;

/** The process-wide client (a worker is spawned on its first call). */
export function readClient(): ReadClient {
    return (client ??= new ReadClient(workerChannel));
}

/** Whether a client exists — the session forwards invalidations only to one that may hold memos. */
export function readClientIfStarted(): ReadClient | undefined {
    return client;
}

/** Every read of queries.ts under its name. */
export const reads = new Proxy({} as Reads, {
    get:
        (_target, name) =>
        (...args: unknown[]) =>
            readClient().call((api) => (api as unknown as Record<PropertyKey, Ask>)[name]!(...args)),
});

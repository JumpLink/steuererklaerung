/**
 * What crosses the boundary between the window and the core.
 *
 * Plain data only: results are the same JSON-shaped models the web API serves, and a failure is a
 * `SerializedError` (worker/reply.ts) rather than a thrown value. The shape follows from the list in
 * queries.ts, of which only the types come along.
 *
 * Pure TS — no gi://, so the tests and the Node build use it unchanged.
 */

import type { PresenterSession } from '../../../core/presenters/session.ts';
import type { Reply } from '../worker/reply.ts';
import type { queries } from './queries.ts';

type Queries = typeof queries;

/** The arguments of a read, without the session it is answered from. */
type Asked<Q> = Q extends (session: PresenterSession, ...args: infer Args) => unknown ? Args : never;
type Answer<Q> = Q extends (...args: never[]) => infer Result ? Awaited<Result> : never;

/** What a view calls: every read of the list, answered later. */
export type Reads = {
    readonly [Name in keyof Queries]: (...args: Asked<Queries[Name]>) => Promise<Answer<Queries[Name]>>;
};

/** The worker's whole API, exposed through Comlink. */
export type ReadApi = {
    [Name in keyof Queries]: (...args: Asked<Queries[Name]>) => Promise<Reply<Answer<Queries[Name]>>>;
} & {
    /** Drop the worker session's memos after a write on the main thread (see PresenterSession.invalidate). */
    invalidate(entityId?: string, year?: number): Promise<void>;
    /** Rebuild one entity's DMS provider after a DMS switch in the settings. */
    reloadDms(entityId: string): Promise<void>;
    ping(): Promise<'pong'>;
};

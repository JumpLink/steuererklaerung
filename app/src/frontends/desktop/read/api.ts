/**
 * The answers behind {@link ReadApi}, wherever they run: in the desktop's read worker (reader.ts), or in
 * the window's own process where no worker can be started (Android).
 */

import { createPresenterSession, type PresenterSession } from '../../../core/presenters/session.ts';
import { guard } from '../worker/reply.ts';
import type { ReadApi } from './protocol.ts';
import { needsSession, queries } from './queries.ts';

type Query = (session: PresenterSession | undefined, ...args: unknown[]) => unknown;

/** Everything the pages may ask for, answered from one presenter session: `make` is called for the first read that needs it. */
export function createReadApi(make: () => PresenterSession = createPresenterSession): ReadApi {
    let session: PresenterSession | undefined;
    const sess = (): PresenterSession => (session ??= make());
    const answers = Object.entries(queries).map(([name, query]) => [
        name,
        (...args: unknown[]) => guard(async () => (query as Query)(needsSession(query) ? sess() : undefined, ...args)),
    ]);

    return {
        ...Object.fromEntries(answers),
        invalidate: async (entityId?: string, year?: number) => {
            session?.invalidate(entityId, year);
        },
        reloadDms: async (entityId: string) => {
            session?.reloadDms(entityId);
        },
        ping: async () => 'pong',
    };
}

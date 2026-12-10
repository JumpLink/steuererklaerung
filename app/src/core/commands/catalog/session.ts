/**
 * The session seam for the catalog (ADR 0006 step 1d).
 *
 * A few core writes need more than their input: the app's {@link PresenterSession} — its caches,
 * its read worker, the derived data it memoizes. A session is a live object; it cannot travel as
 * JSON through a command envelope. So the transport hands it over **beside** the input, in the
 * command's context (the same seam the MCP server uses for its request context).
 *
 * A frontend that has no session gets a fresh one from the core: the write still works, it only
 * misses the frontend's cache invalidation. The desktop always passes its own.
 */

import { createPresenterSession, type PresenterSession } from '../../presenters/session.ts';
import { entityOf, type EntityModel } from '../../presenters/workspace.ts';
import type { CommandContext } from '../registry.ts';

/** The session the caller handed over, or a fresh one. */
export function sessionOf(context?: CommandContext): PresenterSession {
    const extra = context?.extra as { session?: PresenterSession } | undefined;
    return extra?.session ?? createPresenterSession();
}

/**
 * The entity the write belongs to.
 *
 * The id is the one the caller knows; the model is the one the session knows. An id the session
 * does not know is an error — a write to an entity that does not exist would land nowhere.
 */
export function entityOfId(session: PresenterSession, entityId: string): EntityModel {
    const entity = session.workspace.entities.find((e) => e.id === entityId);
    if (!entity) throw new Error(`There is no entity named ${entityId}.`);
    return entity;
}

/** The entity the write belongs to, falling back to the session's default entity. */
export function entityOrDefault(session: PresenterSession, entityId?: string): EntityModel {
    const entity = entityOf(session.workspace, entityId);
    if (!entity) throw new Error(`There is no entity named ${entityId ?? '(default)'}.`);
    return entity;
}

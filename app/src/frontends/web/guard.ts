/**
 * Only the app's own pages may use the web server. It listens on the person's own machine without a
 * login, but every website open in the same browser can send requests there too:
 *
 * - The `Host` must be this machine (or the address the server was told to use). A foreign name that
 *   resolves to 127.0.0.1 would otherwise read the figures (DNS rebinding).
 * - A request that changes something must come from the server's own origin. Browsers name the origin
 *   on every such request; a client that is no browser sends none and is not affected.
 */

import type { MiddlewareHandler } from 'hono';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const WILDCARD = new Set(['0.0.0.0', '::']);
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface RequestFacts {
    method: string;
    host: string | undefined;
    origin: string | undefined;
    fetchSite: string | undefined;
}

function hostnameOf(host: string): string | null {
    try {
        return new URL(`http://${host}`).hostname;
    } catch {
        return null;
    }
}

/** Why the request is refused, or null. `boundTo` is the address the server listens on. */
export function refusal(req: RequestFacts, boundTo: string): string | null {
    const name = req.host ? hostnameOf(req.host) : null;
    // Bound to every address, the server cannot know its own names: then only the origin is checked.
    if (!WILDCARD.has(boundTo) && (!name || (!LOOPBACK.has(name) && name !== hostnameOf(boundTo))))
        return 'Unbekannter Host.';
    if (READS.has(req.method)) return null;
    if (req.fetchSite && req.fetchSite !== 'same-origin') return 'Anfrage von einer fremden Seite.';
    if (req.origin && req.origin !== `http://${req.host}` && req.origin !== `https://${req.host}`)
        return 'Anfrage von einer fremden Seite.';
    return null;
}

/** The middleware in front of every route. */
export function ownPagesOnly(boundTo: string): MiddlewareHandler {
    return async (c, next) => {
        const why = refusal(
            {
                method: c.req.method,
                host: c.req.header('host'),
                origin: c.req.header('origin'),
                fetchSite: c.req.header('sec-fetch-site'),
            },
            boundTo,
        );
        if (why) return c.json({ error: why }, 403);
        await next();
    };
}

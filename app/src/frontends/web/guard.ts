/**
 * Only the app's own pages may use the web server. It listens on the person's own machine, and every
 * website open in the same browser can send requests there too, with the session's cookie:
 *
 * - The `Host` must be `localhost`, an IP address or a name the server was started with. Any other name
 *   may be a foreign one that resolves to this machine and would read the figures (DNS rebinding); an
 *   address in place of a name cannot be rebound.
 * - A request that changes something must come from the server's own origin. Browsers name the origin
 *   on every such request; a client that is no browser sends none and is not affected.
 */

import type { MiddlewareHandler } from 'hono';

const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;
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

/** Is this bind address one only this computer reaches? */
export function isLoopback(host: string): boolean {
    return host === 'localhost' || host === '::1' || host.startsWith('127.');
}

function knownHost(host: string | undefined, ownNames: readonly string[]): boolean {
    const name = host ? hostnameOf(host) : null;
    if (!name) return false;
    // `URL` writes every IPv4 spelling as four decimal numbers and every IPv6 address in brackets.
    if (name === 'localhost' || IPV4.test(name) || name.startsWith('[')) return true;
    return ownNames.some((own) => hostnameOf(own) === name);
}

/** Why the request is refused, or null. `ownNames` are the host names the server was started with. */
export function refusal(req: RequestFacts, ownNames: readonly string[] = []): string | null {
    if (!knownHost(req.host, ownNames)) return 'Unbekannter Host.';
    if (READS.has(req.method)) return null;
    if (req.fetchSite && req.fetchSite !== 'same-origin') return 'Anfrage von einer fremden Seite.';
    if (req.origin && req.origin !== `http://${req.host}` && req.origin !== `https://${req.host}`)
        return 'Anfrage von einer fremden Seite.';
    return null;
}

/** The middleware in front of every route. */
export function ownPagesOnly(ownNames: readonly string[] = []): MiddlewareHandler {
    return async (c, next) => {
        const why = refusal(
            {
                method: c.req.method,
                host: c.req.header('host'),
                origin: c.req.header('origin'),
                fetchSite: c.req.header('sec-fetch-site'),
            },
            ownNames,
        );
        if (why) return c.json({ error: why }, 403);
        await next();
    };
}

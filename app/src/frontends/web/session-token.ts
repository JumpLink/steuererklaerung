/**
 * The session of the web UI. The server has no user accounts, so whoever may use it proves it with a
 * token: a new one at every start, in the address the terminal prints. Without it, every program and
 * every other user of this computer could read the figures and change them.
 *
 * The page trades the token in its address for a cookie and drops it from the address, so it stays out
 * of the history and out of links. A program sends it as `Authorization: Bearer …`.
 *
 * This is no protection from a program that runs as the same person: it can read the files themselves.
 */

import { timingSafeEqual } from 'node:crypto';

import type { MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';

const MIN_LENGTH = 24;

/** A fresh token, or the one a service unit sets for its server. */
export function sessionToken(fixed: string | undefined = process.env.STEUER_WEB_TOKEN): string {
    if (fixed) {
        if (fixed.length < MIN_LENGTH || !/^[\w-]+$/.test(fixed)) {
            throw new Error(
                `STEUER_WEB_TOKEN needs at least ${MIN_LENGTH} characters: letters, digits, "-" and "_" only.`,
            );
        }
        return fixed;
    }
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function same(given: string | undefined, token: string): boolean {
    if (!given) return false;
    const [a, b] = [new TextEncoder().encode(given), new TextEncoder().encode(token)];
    return a.length === b.length && timingSafeEqual(a, b);
}

const REFUSED = 'Diese Sitzung gilt nicht (mehr). Öffne die Adresse, die `steuer web` im Terminal anzeigt.';

/** The middleware in front of every route: only who has the token gets through. */
export function sessionOnly(token: string, port: number): MiddlewareHandler {
    // Cookies are shared by all ports of a host, so each server uses a name of its own.
    const cookie = `steuer_session_${port}`;
    return async (c, next) => {
        const url = new URL(c.req.url);
        const inAddress = url.searchParams.get('token');
        if (inAddress !== null && c.req.method === 'GET' && same(inAddress, token)) {
            setCookie(c, cookie, token, { httpOnly: true, sameSite: 'Lax', path: '/' });
            url.searchParams.delete('token');
            c.header('Referrer-Policy', 'no-referrer');
            return c.redirect(`${url.pathname}${url.search}`, 303);
        }
        const bearer = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1];
        if (same(bearer, token) || same(getCookie(c, cookie), token)) return next();
        if (url.pathname.startsWith('/api/')) return c.json({ error: REFUSED }, 401);
        return c.html(
            `<!doctype html><html lang="de"><meta charset="utf-8"><title>Steuererklärung</title><p>${REFUSED.replace(/`([^`]+)`/, '<code>$1</code>')}</p></html>`,
            401,
        );
    };
}

/** The address to open. A token a service unit set stays out of it, because a service logs what it prints. */
export function openAddress(host: string, port: number, token: string): string {
    // `0.0.0.0` and `::` mean "every address of this computer" and are none to open.
    const name = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    const own = `http://${name.includes(':') && !name.startsWith('[') ? `[${name}]` : name}:${port}/`;
    return token === process.env.STEUER_WEB_TOKEN ? `${own}?token=<STEUER_WEB_TOKEN>` : `${own}?token=${token}`;
}

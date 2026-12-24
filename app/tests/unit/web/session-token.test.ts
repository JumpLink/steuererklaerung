import { afterEach, describe, expect, it, vi } from '@gjsify/unit';
import { Hono } from 'hono';

import { openAddress, sessionOnly, sessionToken } from '../../../src/frontends/web/session-token.ts';

const TOKEN = 'a'.repeat(64);

function server(token = TOKEN, port = 3000) {
    let ran = 0;
    const app = new Hono();
    app.use('*', sessionOnly(token, port));
    app.all('/api/x', (c) => {
        ran++;
        return c.json({ ok: true });
    });
    app.get('/', (c) => c.text('page'));
    return { app, ran: () => ran };
}

export default async () => {
    await describe('the session of the web server', async () => {
        afterEach(async () => {
            vi.unstubAllEnvs();
        });

        await it('lets nobody in without the token, neither to read nor to write', async () => {
            const { app, ran } = server();
            const refused: RequestInit[] = [
                {},
                { method: 'POST' },
                { headers: { cookie: 'steuer_session_3000=' } },
                { headers: { cookie: `steuer_session_3000=${'b'.repeat(64)}` } },
                { headers: { authorization: `Bearer ${TOKEN}x` } },
                { headers: { authorization: TOKEN } },
            ];
            for (const init of refused) expect((await app.request('/api/x', init)).status).toBe(401);
            expect((await app.request('/?token=wrong')).status).toBe(401);
            // A token in the address opens the page. It is no key to an API call.
            expect((await app.request(`/api/x?token=${TOKEN}`, { method: 'POST' })).status).toBe(401);
            expect(ran()).toBe(0);
        });

        await it('says on the page where the address is', async () => {
            const page = await server().app.request('/');
            expect(page.status).toBe(401);
            expect(await page.text()).toContain('steuer web');
        });

        await it('trades the token in the address for a cookie and drops it from there', async () => {
            const { app } = server();
            const first = await app.request(`/?token=${TOKEN}&year=2025`);
            expect(first.status).toBe(303);
            expect(first.headers.get('location')).toBe('/?year=2025');
            const cookie = first.headers.get('set-cookie') ?? '';
            expect(cookie).toContain('HttpOnly');
            expect(cookie).toContain('SameSite=Lax');
            const session = { headers: { cookie: cookie.split(';')[0] } };
            expect((await app.request('/', session)).status).toBe(200);
            expect((await app.request('/api/x', { ...session, method: 'POST' })).status).toBe(200);
        });

        await it('keeps the sessions of two servers on one computer apart', async () => {
            const cookie = `steuer_session_3000=${TOKEN}`;
            expect((await server(TOKEN, 3001).app.request('/api/x', { headers: { cookie } })).status).toBe(401);
        });

        await it('takes the token of a program', async () => {
            const headers = { authorization: `Bearer ${TOKEN}` };
            expect((await server().app.request('/api/x', { headers })).status).toBe(200);
        });

        await it('makes a new token at every start, or takes the one of the service', async () => {
            const [a, b] = [sessionToken(undefined), sessionToken(undefined)];
            expect(a).toHaveLength(64);
            expect(a === b).toBe(false);
            expect(sessionToken('service-token-0123456789')).toBe('service-token-0123456789');
            for (const weak of ['short', 'with space 0123456789 0123456789'])
                expect(() => sessionToken(weak)).toThrow('STEUER_WEB_TOKEN');
        });

        await it('prints an address one can open, without the token of a service', async () => {
            expect(openAddress('127.0.0.1', 3000, TOKEN)).toBe(`http://127.0.0.1:3000/?token=${TOKEN}`);
            expect(openAddress('0.0.0.0', 3000, TOKEN)).toBe(`http://localhost:3000/?token=${TOKEN}`);
            expect(openAddress('::1', 3000, TOKEN)).toBe(`http://[::1]:3000/?token=${TOKEN}`);
            vi.stubEnv('STEUER_WEB_TOKEN', TOKEN);
            expect(openAddress('127.0.0.1', 3000, TOKEN)).not.toContain(TOKEN);
        });
    });
};

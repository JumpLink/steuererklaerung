import { describe, it, expect } from '@gjsify/unit';
import { Hono } from 'hono';

import { ownPagesOnly, refusal } from '../../../src/frontends/web/guard.ts';
import { JobBoard } from '../../../src/frontends/web/jobs.ts';

const facts = (over: Partial<Parameters<typeof refusal>[0]> = {}) => ({
    method: 'POST',
    host: '127.0.0.1:8787',
    origin: 'http://127.0.0.1:8787',
    fetchSite: 'same-origin',
    ...over,
});

export default async () => {
    await describe('the web server only serves its own pages', async () => {
        await it('lets the own page read and write, under each loopback name', async () => {
            for (const host of ['127.0.0.1:8787', 'localhost:8787', '[::1]:8787'])
                expect(refusal(facts({ host, origin: `http://${host}` }), '127.0.0.1')).toBe(null);
        });

        await it('refuses writes from another site, another port and a sandboxed page', async () => {
            const foreign = [
                { origin: 'https://example.org', fetchSite: 'cross-site' },
                { origin: 'https://example.org', fetchSite: undefined },
                { origin: 'http://127.0.0.1:9999', fetchSite: 'same-site' },
                { origin: 'null', fetchSite: undefined },
            ];
            for (const over of foreign) expect(refusal(facts(over), '127.0.0.1')).not.toBe(null);
        });

        await it('refuses a foreign host name even for reading', async () => {
            const read = { method: 'GET', origin: undefined, fetchSite: undefined };
            expect(refusal(facts({ ...read, host: 'rebind.example.org:8787' }), '127.0.0.1')).not.toBe(null);
            expect(refusal(facts({ ...read, host: undefined }), '127.0.0.1')).not.toBe(null);
            expect(refusal(facts({ ...read, host: '192.0.2.10:8787' }), '192.0.2.10')).toBe(null);
        });

        await it('does not stand in the way of a client that is no browser', async () => {
            expect(refusal(facts({ origin: undefined, fetchSite: undefined }), '127.0.0.1')).toBe(null);
        });

        await it('stops the request before the route runs', async () => {
            let ran = 0;
            const app = new Hono();
            app.use('*', ownPagesOnly('127.0.0.1'));
            app.post('/api/x', (c) => {
                ran++;
                return c.json({ ok: true });
            });
            const send = (origin: string) =>
                app.request('/api/x', { method: 'POST', headers: { host: '127.0.0.1:8787', origin } });
            expect((await send('https://example.org')).status).toBe(403);
            expect(ran).toBe(0);
            expect((await send('http://127.0.0.1:8787')).status).toBe(200);
            expect(ran).toBe(1);
        });
    });

    await describe('JobBoard', async () => {
        const finished = async (board: JobBoard, id: string) => {
            for (;;) {
                const job = board.take(id);
                if (job?.status !== 'running') return job;
                await new Promise((res) => setTimeout(res, 1));
            }
        };

        await it('hands out the result once', async () => {
            const board = new JobBoard();
            const { jobId } = board.start(async () => ({ n: 1 }));
            expect(board.take(jobId)).toStrictEqual({ status: 'running' });
            expect(await finished(board, jobId)).toStrictEqual({ status: 'done', result: { n: 1 } });
            expect(board.take(jobId)).toBe(null);
        });

        await it('hands out the message of a failure', async () => {
            const board = new JobBoard();
            const { jobId } = board.start(async () => {
                throw new Error('Nicht offen');
            });
            expect(await finished(board, jobId)).toStrictEqual({ status: 'error', error: 'Nicht offen' });
        });
    });
};

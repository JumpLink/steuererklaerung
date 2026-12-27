/**
 * The two ways to the core for a window in a browser: the reads take the place of the desktop's read worker
 * (`desktop/read/channel.ts`), the actions that of `core/commands/catalog/run.ts`. Both ask the server the page
 * came from; the browser sends the cookie of the session along.
 */

import type { RunActionOptions } from '../../../core/commands/catalog/run.ts';
import { _ } from '../../../core/lib/i18n.ts';
import type { ReadApi } from '../../desktop/read/protocol.ts';
import type { WorkerChannel } from '../../desktop/worker/client.ts';
import { rehydrateError, type Reply } from '../../desktop/worker/reply.ts';
import { isWebRead, takesEntity } from './reads.ts';
import { fromWire, toWire } from './wire.ts';

export type Fetch = (path: string, init: RequestInit) => Promise<Response>;

const browserFetch: Fetch = (path, init) => fetch(path, init);

async function refusal(response: Response): Promise<Error> {
    const said = await response.json().then(
        (body: { error?: unknown }) => body.error,
        () => null,
    );
    return new Error(typeof said === 'string' ? said : _('The server did not answer as expected.'));
}

async function ask(
    send: Fetch,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
): Promise<Reply<unknown>> {
    const response = await send(`/api/window/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: toWire(body),
    });
    if (!response.ok) throw await refusal(response);
    return fromWire(await response.text()) as Reply<unknown>;
}

export function webReadChannel(send: Fetch = browserFetch): WorkerChannel<ReadApi> {
    const forget = async (): Promise<void> => {
        await send('/api/window/forget', { method: 'POST' });
    };
    const own: Record<string, unknown> = { invalidate: forget, reloadDms: forget, ping: async () => 'pong' };
    const api = new Proxy(own, {
        get: (target, name) => {
            if (typeof name !== 'string' || Object.hasOwn(target, name)) return target[name as string];
            if (!isWebRead(name)) return undefined;
            return (...args: unknown[]) => {
                const [first, ...rest] = args;
                const sent = takesEntity(name) ? [(first as { id: string }).id, ...rest] : args;
                return ask(send, `read/${name}`, sent);
            };
        },
    });
    return { api: api as unknown as ReadApi, close: () => undefined };
}

/** {@link RunActionOptions} as the window gives them. The session in `context.extra` is the server's own. */
export function webRunAction(send: Fetch = browserFetch) {
    return async (name: string, input: unknown, opts: RunActionOptions): Promise<unknown> => {
        const signal = opts.context?.signal;
        signal?.throwIfAborted();
        const call = crypto.randomUUID();
        const cancel = (): void => {
            send(`/api/window/cancel/${call}`, { method: 'POST' }).catch(() => undefined);
        };
        signal?.addEventListener('abort', cancel, { once: true });
        try {
            const reply = await ask(send, `action/${name}`, input, { 'x-call': call });
            if (!reply.ok) throw rehydrateError(reply.error);
            return reply.value;
        } finally {
            signal?.removeEventListener('abort', cancel);
        }
    };
}

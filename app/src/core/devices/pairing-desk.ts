/**
 * Asking the running node for a pairing code from another process.
 *
 * The node belongs to one process per data directory (`steuer serve`, or the child of the app),
 * while the person sits in front of another one: the window, or a second terminal. The two meet in
 * `devices/pairing.json`. The file holds the code for the five minutes it is good for, readable by
 * the owner only and beside the private keys, which are worth more.
 */

import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';

import { z } from 'zod';

import { writePrivate } from '../lib/private-file.ts';
import { DeviceError, type DeviceFiles } from './files.ts';

/** How long a running node may take to answer, and how old a request may be when it is read. */
const ANSWER_MS = 10_000;
const POLL_MS = 250;

const DeskSchema = z.discriminatedUnion('state', [
    z.object({ state: z.literal('wanted'), id: z.string(), at: z.number() }),
    z.object({ state: z.literal('open'), id: z.string(), at: z.number(), uri: z.string(), expiresAt: z.string() }),
    z.object({
        state: z.literal('ended'),
        id: z.string(),
        at: z.number(),
        device: z.object({ id: z.string(), name: z.string() }).nullable(),
        error: z.string().nullable(),
    }),
]);
type Desk = z.infer<typeof DeskSchema>;

function read(files: DeviceFiles): Desk | null {
    try {
        return DeskSchema.parse(JSON.parse(readFileSync(files.pairingFile, 'utf-8')));
    } catch {
        // No request, or none this version understands: nobody waits for a code.
        return null;
    }
}

function write(files: DeviceFiles, desk: Desk): void {
    writePrivate(files.pairingFile, `${JSON.stringify(desk)}\n`);
}

/** What the node lends the desk: the offer of a pairing code. */
export interface DeskOffer {
    uri: string;
    expiresAt: Date;
    done: Promise<{ id: string; name: string } | null>;
    cancel(): void;
}

/** The node's side: shows a code while somebody asks for one, and takes it back when they left. */
export class PairingDesk {
    readonly #files: DeviceFiles;
    readonly #open: () => DeskOffer;
    #served: { id: string; offer: DeskOffer } | undefined;

    constructor(files: DeviceFiles, open: () => DeskOffer) {
        this.#files = files;
        this.#open = open;
    }

    look(): void {
        const desk = read(this.#files);
        if (this.#served && desk?.id !== this.#served.id) {
            this.#served.offer.cancel();
            this.#served = undefined;
        }
        if (desk?.state !== 'wanted' || Date.now() - desk.at > ANSWER_MS) return;
        const { id } = desk;
        try {
            const offer = this.#open();
            this.#served = { id, offer };
            write(this.#files, {
                state: 'open',
                id,
                at: Date.now(),
                uri: offer.uri,
                expiresAt: offer.expiresAt.toISOString(),
            });
            void offer.done.then((device) => this.#end(id, device, null));
        } catch (err) {
            this.#end(id, null, err instanceof Error ? err.message : String(err));
        }
    }

    /** Take a shown code back: the node is going away. */
    close(): void {
        this.#served?.offer.cancel();
    }

    #end(id: string, device: { id: string; name: string } | null, error: string | null): void {
        if (this.#served?.id === id) this.#served = undefined;
        // Whoever asked and left has removed the file, or somebody else asked since.
        if (read(this.#files)?.id === id) {
            write(this.#files, { state: 'ended', id, at: Date.now(), device, error });
        }
    }
}

export interface PairingRequest {
    /** Resolves with the code as soon as the node shows one. */
    code: Promise<{ uri: string; expiresAt: Date }>;
    /** The device that paired, or null when the code expired, was burned or was cancelled. */
    done: Promise<{ id: string; name: string } | null>;
    cancel(): void;
}

/** Ask the running node of this instance for a pairing code. */
export function requestPairing(files: DeviceFiles): PairingRequest {
    const now = read(files);
    const busy =
        (now?.state === 'wanted' && Date.now() - now.at <= ANSWER_MS) ||
        (now?.state === 'open' && Date.parse(now.expiresAt) > Date.now());
    if (busy) throw new DeviceError('pairing-open', 'A pairing code is already open.');

    const id = randomUUID();
    const askedAt = Date.now();
    write(files, { state: 'wanted', id, at: askedAt });

    let cancelled = false;
    let show!: (code: { uri: string; expiresAt: Date }) => void;
    let refuse!: (err: Error) => void;
    const code = new Promise<{ uri: string; expiresAt: Date }>((resolve, reject) => {
        show = resolve;
        refuse = reject;
    });
    // Whoever only waits for the end learns about a failure there.
    code.catch(() => undefined);

    const wait = async (): Promise<{ id: string; name: string } | null> => {
        for (;;) {
            const desk = read(files);
            if (cancelled || desk?.id !== id) return null;
            if (desk.state === 'open') {
                show({ uri: desk.uri, expiresAt: new Date(desk.expiresAt) });
                // A node that was killed cannot say that its code ended.
                if (Date.parse(desk.expiresAt) + ANSWER_MS < Date.now()) return null;
            } else if (desk.state === 'ended') {
                if (desk.error) throw new DeviceError('pairing-failed', desk.error);
                return desk.device;
            } else if (Date.now() - askedAt > ANSWER_MS) {
                throw new DeviceError('node-not-running', 'The device service of this app does not run.');
            }
            await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
    };
    const leave = (): void => {
        if (read(files)?.id === id) rmSync(files.pairingFile, { force: true });
    };
    const done = wait().finally(leave);
    done.then(() => refuse(new DeviceError('pairing-failed', 'The pairing code ended before it was shown.')), refuse);
    return {
        code,
        done,
        cancel: () => {
            cancelled = true;
            leave();
        },
    };
}

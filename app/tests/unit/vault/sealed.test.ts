/** What a copy asks of the main device: reads it cannot answer itself, and a return sent with a typed PIN. Loopback only. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { uuidv7 } from '../../../src/core/commands/envelope.ts';
import { defineAction, type ActionDefinition } from '../../../src/core/commands/registry.ts';
import { DeviceFiles } from '../../../src/core/devices/index.ts';
import { Outbox } from '../../../src/core/vault/outbox.ts';
import { seal, SealingKeys } from '../../../src/core/vault/sealed.ts';
import { Machine, until } from '../../helpers/vault-machine.ts';

const PIN = 'geheim-4711';
/** Several devices and many calls: more than the usual five seconds on a busy machine. */
const SLOW_MS = 20_000;
const FILING = { entityId: 'muster', year: 2025, formType: 'uste', mode: 'live', allowLive: true };

const failure = (work: Promise<unknown>): Promise<string> =>
    work.then(
        () => '',
        (err: { code?: string; message: string }) => err.code ?? err.message,
    );

export default async () => {
    await describe('what only the main device can do', async () => {
        let dir = '';
        let machines: Machine[] = [];
        let main: Machine;
        /** What the stand-in of the submission got, and what lay in every outbox meanwhile. */
        let sent: Record<string, unknown>[] = [];
        let onDisk: string[] = [];

        const machine = async (name: string, to?: Machine, role: 'client' | 'server' = 'client'): Promise<Machine> => {
            const made = new Machine(join(dir, name));
            machines.push(made);
            await made.start();
            if (!to) return made;
            await made.pairWith(to);
            await made.join(to, role);
            expect(await until(() => made.state.version > 0)).toBe(true);
            return made;
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-sealed-'));
            machines = [];
            sent = [];
            onDisk = [];
            main = await machine('main');
            main.contact('c1', 'Erika Muster');
            const submit = async (input: Record<string, unknown>): Promise<unknown> => {
                sent.push(input);
                onDisk.push(...machines.flatMap((m) => m.outbox()));
                return input.pin === PIN ? { ok: true, message: 'sent' } : { ok: false, message: 'wrong PIN' };
            };
            main.actions = {
                submit_filing: { ...CATALOG.submit_filing, run: submit } as ActionDefinition,
                query_tax_account: { ...CATALOG.query_tax_account, run: async (input) => ({ asked: input }) },
            };
        });
        afterEach(async () => {
            await Promise.all(machines.map((m) => m.stop()));
            rmSync(dir, { recursive: true, force: true });
        });

        await it(
            'answers a read, also through a server, and nothing of it stays',
            async () => {
                const server = await machine('server', main, 'server');
                const phone = await machine('phone', server);
                const input = { entityId: 'muster', check: true };
                expect(await phone.ask('query_tax_account', input)).toStrictEqual({ asked: input });
                expect(main.journal().length).toBe(0);
                for (const m of [phone, server]) expect(m.outbox()).toStrictEqual([]);
            },
            SLOW_MS,
        );

        await it('sends no secret and no path with a read, and answers only what may travel', async () => {
            const phone = await machine('phone', main);
            expect(await failure(phone.ask('query_tax_account', { entityId: 'muster', pin: PIN }))).toBe('not-main');
            const path = { entityId: 'muster', keystorePath: '/x.pfx' };
            expect(await failure(phone.ask('query_tax_account', path))).toBe('not-main');
            expect(await failure(phone.ask('list_contacts', { entityId: 'muster' }))).toContain('does not answer');
            await main.stop();
            expect(await until(() => !phone.node!.connected(main.id))).toBe(true);
            expect(await failure(phone.ask('query_tax_account', { entityId: 'muster' }))).toBe('not-connected');
        });

        await it(
            'submits with the PIN typed on the phone, which no file holds',
            async () => {
                const server = await machine('server', main, 'server');
                const phone = await machine('phone', server);
                expect(await phone.run('submit_filing', { ...FILING, pin: PIN })).toStrictEqual({
                    ok: true,
                    message: 'sent',
                });
                expect(sent.map((input) => input.pin)).toStrictEqual([PIN]);
                // Both hold the encrypted command while it runs.
                expect(onDisk.length).toBe(2);
                expect(onDisk.some((text) => text.includes(PIN))).toBe(false);
                expect(onDisk.every((text) => text.includes('"sealed"'))).toBe(true);
                const [row] = main.journal();
                expect(row.device).toBe(`${phone.id} via ${server.id}`);
                expect((row.input as { pin: string }).pin).toBe('[redacted]');
                expect(await until(() => phone.pending.length === 0)).toBe(true);
            },
            SLOW_MS,
        );

        await it('reports a refused submission like the main device does', async () => {
            const phone = await machine('phone', main);
            const answer = await phone.run('submit_filing', { ...FILING, pin: 'falsch' });
            expect(answer).toStrictEqual({ ok: false, message: 'wrong PIN' });
            expect(main.journal()[0].status).toBe('rejected');
        });

        await it(
            'stops taking submissions after five failures',
            async () => {
                const phone = await machine('phone', main);
                for (let i = 0; i < 5; i++) await phone.run('submit_filing', { ...FILING, pin: `falsch-${i}` });
                expect(await failure(phone.run('submit_filing', { ...FILING, pin: PIN }))).toContain('Too many');
                expect(sent.length).toBe(5);
            },
            SLOW_MS,
        );

        await it(
            'counts attempts that run at the same time',
            async () => {
                const phone = await machine('phone', main);
                const tries = Array.from({ length: 8 }, (_none, i) =>
                    failure(phone.run('submit_filing', { ...FILING, pin: `falsch-${i}` })),
                );
                const refusedOnes = (await Promise.all(tries)).filter((why) => why.includes('Too many'));
                expect(refusedOnes.length).toBe(3);
                expect(sent.length).toBe(5);
            },
            SLOW_MS,
        );

        await it('does not fall back to a stored PIN when another field looks like a secret', async () => {
            const phone = await machine('phone', main);
            const vaultId = phone.state.vaultId!;
            const envelope = {
                id: uuidv7(),
                device: phone.id,
                epoch: phone.state.epoch,
                action: 'submit_filing',
                schema: CATALOG.submit_filing.schemaVersion,
                origin: 'desktop' as const,
            };
            const outbox = new Outbox(phone.files.dir);
            const put = (over: object): unknown =>
                outbox.put({
                    envelope: { ...envelope, input: {} },
                    vaultId,
                    from: null,
                    kind: 'live',
                    touches: [],
                    dependsOn: [],
                    state: 'queued',
                    answer: null,
                    ...over,
                });
            const asked = { id: uuidv7(), vaultId, mainId: main.id };
            put({ kind: 'key', envelope: { ...envelope, id: asked.id, input: {} } });
            expect(await until(() => outbox.get(asked.id)?.state === 'accepted')).toBe(true);
            const forged = { ...envelope, input: { ...FILING, mode: 'test', xpin: 'x' } };
            put({ sealed: await seal(forged, outbox.get(asked.id)?.answer, asked) });
            expect(await until(() => outbox.get(envelope.id)?.state === 'rejected')).toBe(true);
            expect(String(outbox.get(envelope.id)?.answer)).toContain('pin is missing');
            expect(sent.length).toBe(0);
        });

        await it('needs the PIN, the person and a file of the main device', async () => {
            const phone = await machine('phone', main);
            const run = (over: object, origin?: 'assistant' | 'mcp' | 'web'): Promise<string> =>
                failure(phone.run('submit_filing', { ...FILING, ...over }, origin ? { origin } : {}));
            expect(await run({})).toBe('needs-secret');
            expect(await run({ pin: PIN, keystorePath: '/x.pfx' })).toBe('not-main');
            for (const origin of ['assistant', 'mcp', 'web'] as const) {
                expect(await run({ pin: PIN }, origin)).toBe('not-main');
            }
            expect(sent.length).toBe(0);
        });

        await it('refuses a submission that comes without the encryption', async () => {
            const phone = await machine('phone', main);
            const outbox = new Outbox(phone.files.dir);
            const id = uuidv7();
            outbox.put({
                envelope: {
                    id,
                    device: phone.id,
                    epoch: phone.state.epoch,
                    action: 'submit_filing',
                    schema: CATALOG.submit_filing.schemaVersion,
                    input: { ...FILING, pin: PIN },
                    origin: 'desktop',
                },
                vaultId: phone.state.vaultId!,
                from: null,
                kind: 'live',
                touches: [],
                dependsOn: [],
                state: 'queued',
                answer: null,
            });
            expect(await until(() => outbox.get(id)?.state === 'rejected')).toBe(true);
            expect(sent.length).toBe(0);
        });
    });

    await describe('the key for one command', async () => {
        let dir = '';
        let now = 0;
        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-key-'));
            now = 1_000_000;
        });
        afterEach(async () => rmSync(dir, { recursive: true, force: true }));

        const device = (name: string): { id: string; keys: SealingKeys } => {
            const identity = new DeviceFiles(join(dir, name), undefined).identity();
            return {
                id: identity.deviceId,
                keys: new SealingKeys(
                    () => identity,
                    () => now,
                ),
            };
        };
        const command = (): { id: string; action: string; schema: number; input: Record<string, unknown> } => ({
            id: uuidv7(),
            action: 'submit_filing',
            schema: 3,
            input: { pin: PIN },
        });

        await it('opens its command once, and no other one', async () => {
            const main = device('main');
            const asked = { id: uuidv7(), vaultId: 'books', mainId: main.id };
            const mine = command();
            const sealed = await seal(mine, await main.keys.offer(asked.id, 'books'), asked);
            expect(await main.keys.open(sealed, mine)).toStrictEqual({ pin: PIN });
            expect(await failure(main.keys.open(sealed, mine))).toContain('too late');
            const again = await seal(mine, await main.keys.offer(asked.id, 'books'), asked);
            expect(await failure(main.keys.open(again, command()))).toContain('another change');
        });

        await it('is taken from the main device only, for the question that was asked', async () => {
            const main = device('main');
            const server = device('server');
            const asked = { id: uuidv7(), vaultId: 'books', mainId: main.id };
            expect(await failure(seal(command(), await server.keys.offer(asked.id, 'books'), asked))).toBe('bad-key');
            expect(await failure(seal(command(), await main.keys.offer(uuidv7(), 'books'), asked))).toBe('bad-key');
            expect(await failure(seal(command(), await main.keys.offer(asked.id, 'others'), asked))).toBe('bad-key');
            expect(await failure(seal(command(), 'nonsense', asked))).toBe('bad-key');
        });

        await it('expires', async () => {
            const main = device('main');
            const asked = { id: uuidv7(), vaultId: 'books', mainId: main.id };
            const mine = command();
            const sealed = await seal(mine, await main.keys.offer(asked.id, 'books'), asked);
            now += 6 * 60_000;
            expect(await failure(main.keys.open(sealed, mine))).toContain('too late');
        });
    });

    await describe('which actions may be asked of the main device', async () => {
        await it('is what only the person sends, and the reads that need ERiC', async () => {
            const all = Object.values(CATALOG);
            expect(
                all
                    .filter((a) => a.onCopy === 'sealed')
                    .map((a) => a.name)
                    .sort(),
            ).toStrictEqual(['fetch_prefilled_data', 'send_tax_office_message', 'submit_filing']);
            const reads = all.filter((a) => a.effects === 'read' && a.onCopy).map((a) => a.name);
            expect(reads.sort()).toStrictEqual([
                'check_tax_office_message',
                'query_tax_account',
                'read_eric_status',
                'validate_est_eric',
                'validate_euer_eric',
                'validate_feststellung_eric',
                'validate_gewst_eric',
                'validate_uste_eric',
                'validate_ustva_eric',
            ]);
        });

        await it('is checked where an action is defined', async () => {
            const base = { name: 'x', schemaVersion: 1, description: 'x', run: () => null };
            const secret = z.object({ pin: z.string() });
            const plain = z.object({ id: z.string() });
            const thrown = (fn: () => unknown): boolean => {
                try {
                    fn();
                    return false;
                } catch {
                    return true;
                }
            };
            const read = { ...base, effects: 'read', network: false } as const;
            expect(thrown(() => defineAction({ ...read, input: secret, onCopy: 'live' }))).toBe(true);
            expect(thrown(() => defineAction({ ...read, input: plain, onCopy: 'offline' }))).toBe(true);
            expect(thrown(() => defineAction({ ...read, input: plain, answersHere: () => true }))).toBe(true);
            const write = { ...base, effects: 'external' } as const;
            expect(thrown(() => defineAction({ ...write, input: secret, onCopy: 'sealed' }))).toBe(true);
            const own = { ...write, personOnly: true, personOnlyReason: 'the person' } as const;
            expect(thrown(() => defineAction({ ...own, input: plain, onCopy: 'sealed' }))).toBe(true);
            expect(thrown(() => defineAction({ ...own, input: secret, onCopy: 'sealed' }))).toBe(false);
        });
    });
};

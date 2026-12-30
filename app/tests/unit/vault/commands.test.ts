/** Changes made on a copy: sent to the main device, kept while it is away, refused, taken back. Loopback only. */
import { afterEach, beforeEach, describe, expect, it as test } from '@gjsify/unit';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { appendCommand, migrate, openLedger, withStoreWrites } from '@steuererklaerung/store';

import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { uuidv7 } from '../../../src/core/commands/envelope.ts';
import { revokeDevice } from '../../../src/core/devices/index.ts';
import { CommandExchange } from '../../../src/core/vault/commands.ts';
import { becomeMainDevice, discardChange, syncStatus } from '../../../src/core/vault/index.ts';
import { Outbox, packChange, unpackChange } from '../../../src/core/vault/outbox.ts';
import { buildsOn } from '../../../src/core/vault/send.ts';
import { ALONE, vaultStatePath, writeVaultState } from '../../../src/core/vault/state.ts';
import { Machine, until } from '../../helpers/vault-machine.ts';

/** Two or three devices with their stores run at once here, which a busy computer takes its time for. */
const it = (name: string, run: () => Promise<void>): Promise<void> => test(name, run, { timeout: 15_000 });

const failure = (work: Promise<unknown>): Promise<string> =>
    work.then(
        () => '',
        (err: { code?: string; message: string }) => err.code ?? err.message,
    );

export default async () => {
    await describe('changes on a copy', async () => {
        let dir = '';
        let machines: Machine[] = [];
        const machine = async (name: string): Promise<Machine> => {
            const made = new Machine(join(dir, name));
            machines.push(made);
            return made.start();
        };
        const joined = async (name: string, to: Machine, role: 'client' | 'server' = 'client'): Promise<Machine> => {
            const made = await machine(name);
            await made.pairWith(to);
            await made.join(to, role);
            expect(await until(() => made.state.version > 0)).toBe(true);
            return made;
        };
        const pair = async (): Promise<{ main: Machine; laptop: Machine }> => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            return { main, laptop: await joined('laptop', main) };
        };
        const save = (m: Machine, name: string, over: Record<string, unknown> = {}): Promise<{ id: string }> =>
            m.run('save_contact', { entityId: 'muster', name, ...over }) as Promise<{ id: string }>;

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-change-'));
            machines = [];
        });
        afterEach(async () => {
            await Promise.all(machines.map((m) => m.stop()));
            rmSync(dir, { recursive: true, force: true });
        });

        await it('shows a change at once and hands it to the main device', async () => {
            const { main, laptop } = await pair();
            const { id } = await save(laptop, 'Max Muster');
            expect(laptop.contacts()).toStrictEqual(['Erika Muster', 'Max Muster']);
            expect(await until(() => main.contacts().includes('Max Muster'))).toBe(true);
            expect(await until(() => laptop.pending.length === 0)).toBe(true);
            // One contact under one id on both devices, and the journal says who made it.
            expect(laptop.contacts()).toStrictEqual(['Erika Muster', 'Max Muster']);
            expect((main.journal()[0].answer as { id: string }).id).toBe(id);
            expect(main.journal()[0].device).toBe(laptop.id);
            expect(laptop.journal().length).toBe(1);
        });

        await it('keeps changes while the main device is away, and shows them over a new state', async () => {
            const { main, laptop } = await pair();
            await main.stop();
            const { id } = await save(laptop, 'Max Muster');
            await save(laptop, 'Max Mustermann', { id });
            expect(laptop.pending.map((p) => p.state)).toStrictEqual(['queued', 'queued']);
            expect(syncStatus(laptop.files).pendingChanges).toBe(2);
            main.contact('c9', 'Neu am Hauptgerät');
            await main.start();
            expect(await until(() => laptop.pending.length === 0)).toBe(true);
            const all = ['Erika Muster', 'Max Mustermann', 'Neu am Hauptgerät'];
            expect(main.contacts()).toStrictEqual(all);
            expect(laptop.contacts()).toStrictEqual(all);
        });

        await it('reports a row that changed on the main device, and what builds on it', async () => {
            const { main, laptop } = await pair();
            await main.stop();
            await save(laptop, 'Erika vom Laptop', { id: 'c1' });
            await save(laptop, 'Erika vom Laptop, neu', { id: 'c1' });
            await save(main, 'Erika vom Hauptgerät', { id: 'c1' });
            await main.start();
            expect(await until(() => laptop.pending.every((p) => !['queued', 'sent'].includes(p.state)))).toBe(true);
            expect(laptop.pending.map((p) => p.state)).toStrictEqual(['conflict', 'rejected']);
            expect(await until(() => laptop.contacts()[0] === 'Erika vom Hauptgerät')).toBe(true);
            expect(main.contacts()).toStrictEqual(['Erika vom Hauptgerät']);
            expect(syncStatus(laptop.files).refusedChanges).toBe(2);
            for (const { id } of laptop.pending) await discardChange(id, laptop.files);
            expect(laptop.pending.length).toBe(0);
        });

        await it('takes back a waiting change with the ones that build on it', async () => {
            const { main, laptop } = await pair();
            await main.stop();
            const { id } = await save(laptop, 'Vertippt');
            await save(laptop, 'Vertippt, zwei', { id });
            await save(laptop, 'Bleibt');
            const first = laptop.pending[0].id;
            expect((await discardChange(first, laptop.files)).discarded.length).toBe(2);
            expect(laptop.pending.length).toBe(1);
            await main.start();
            expect(await until(() => laptop.pending.length === 0)).toBe(true);
            expect(await until(() => laptop.contacts().length === 2)).toBe(true);
            expect(laptop.contacts()).toStrictEqual(['Bleibt', 'Erika Muster']);
        });

        await it('runs a live action on the main device, and refuses it without a connection', async () => {
            const { main, laptop } = await pair();
            const contract = { entityId: 'muster', name: 'Hosting', counterparty: 'Beispiel GmbH' };
            const saved = (await laptop.run('save_contract', contract)) as { name: string };
            expect(saved.name).toBe('Hosting');
            const names = (m: Machine): unknown[] => m.ledger((db) => db.prepare('SELECT name FROM contracts').all());
            expect(names(main).length).toBe(1);
            // The answer comes together with the state that shows it.
            expect(names(laptop).length).toBe(1);
            expect(await failure(laptop.run('archive_contract', { id: 'gibt-es-nicht' }))).not.toBe('');
            await main.stop();
            expect(await until(() => syncStatus(laptop.files).progress?.source === null)).toBe(true);
            expect(await failure(laptop.run('save_contract', contract))).toBe('not-connected');
            expect(laptop.pending.length).toBe(0);
        });

        await it('passes changes on through a server', async () => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            const server = await joined('server', main, 'server');
            const phone = await joined('phone', server);
            await save(phone, 'Über den Server');
            expect(await until(() => main.contacts().length === 2)).toBe(true);
            expect(main.journal()[0].device).toBe(`${phone.id} via ${server.id}`);
            expect(await until(() => phone.pending.length === 0)).toBe(true);
        });

        await it('keeps changes on a server until the main device comes back', async () => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            const server = await joined('server', main, 'server');
            const phone = await joined('phone', server);
            await main.stop();
            expect(await until(() => !server.node!.connected(main.id))).toBe(true);
            await save(phone, 'Später');
            expect(await until(() => phone.pending[0]?.state === 'sent')).toBe(true);
            // The server hands on what the main device confirmed, nothing else.
            expect(server.contacts().length).toBe(1);
            expect(await failure(phone.run('save_contract', { entityId: 'muster', name: 'X' }))).toContain('server');
            // The phone may be gone by then: the server has its change.
            await phone.stop();
            await main.start();
            expect(await until(() => main.contacts().includes('Später'))).toBe(true);
            await phone.start();
            expect(await until(() => phone.pending.length === 0)).toBe(true);
            expect(phone.contacts().length).toBe(2);
        });

        /** Files a receipt as a contact named after it, so that a test sees how often and where that happened. */
        const filing = (...devices: Machine[]): void => {
            for (const m of devices) {
                m.actions.store_receipt = {
                    ...CATALOG.store_receipt,
                    run: async ({ filename, bytes }: { filename: string; bytes: Uint8Array }) => {
                        m.contact(`receipt-${m.contacts().length}`, `${filename}, ${bytes.length} bytes`);
                        return { id: filename };
                    },
                } as never;
            }
        };
        const photo = { entityId: 'muster', filename: 'Bon.pdf', bytes: new Uint8Array([1, 2, 3]) };

        await it('keeps a receipt while the main device is away, and files it once there', async () => {
            const { main, laptop } = await pair();
            filing(main, laptop);
            expect(await laptop.run('store_receipt', photo, { mayWait: true })).toStrictEqual({ id: 'Bon.pdf' });
            await main.stop();
            expect(await until(() => syncStatus(laptop.files).progress?.source === null)).toBe(true);
            expect(await failure(laptop.run('store_receipt', photo))).toBe('not-connected');
            expect(await laptop.run('store_receipt', { ...photo, filename: 'Zwei.pdf' }, { mayWait: true })).toBe(
                'waiting',
            );
            expect(laptop.pending.map((p) => [p.state, p.input])).toStrictEqual([
                ['queued', { entityId: 'muster', filename: 'Zwei.pdf' }],
            ]);
            // A list of the copy shows it only when the main device has it.
            expect(laptop.contacts()).toStrictEqual(['Bon.pdf, 3 bytes', 'Erika Muster']);
            await main.start();
            expect(await until(() => laptop.pending.length === 0)).toBe(true);
            const all = ['Bon.pdf, 3 bytes', 'Erika Muster', 'Zwei.pdf, 3 bytes'];
            expect(main.contacts()).toStrictEqual(all);
            expect(laptop.contacts()).toStrictEqual(all);
        });

        await it('keeps a receipt behind a server whose main device is off', async () => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            const server = await joined('server', main, 'server');
            const phone = await joined('phone', server);
            filing(main, server, phone);
            await main.stop();
            expect(await until(() => !server.node!.connected(main.id))).toBe(true);
            expect(await phone.run('store_receipt', photo, { mayWait: true })).toBe('waiting');
            expect(await until(() => phone.pending[0]?.state === 'sent')).toBe(true);
            await main.start();
            expect(await until(() => phone.pending.length === 0)).toBe(true);
            expect(main.contacts()).toStrictEqual(['Bon.pdf, 3 bytes', 'Erika Muster']);
            expect(server.contacts()).toStrictEqual(main.contacts());
        });

        await it('files the kept receipt itself when the device takes over', async () => {
            const { main, laptop } = await pair();
            filing(laptop);
            await main.stop();
            expect(await until(() => syncStatus(laptop.files).progress?.source === null)).toBe(true);
            expect(await laptop.run('store_receipt', photo, { mayWait: true })).toBe('waiting');
            withStoreWrites(() => becomeMainDevice(laptop.files, laptop.sources.ledgerPath));
            expect(await until(() => laptop.pending.length === 0)).toBe(true);
            expect(laptop.contacts()).toStrictEqual(['Bon.pdf, 3 bytes', 'Erika Muster']);
            expect(laptop.journal().map((row) => row.status)).toStrictEqual(['accepted']);
        });

        await it('drops what a server holds for a device that was revoked', async () => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            const server = await joined('server', main, 'server');
            const phone = await joined('phone', server);
            await main.stop();
            expect(await until(() => !server.node!.connected(main.id))).toBe(true);
            await save(phone, 'Vom verlorenen Telefon');
            expect(await until(() => phone.pending[0]?.state === 'sent')).toBe(true);
            await phone.stop();
            revokeDevice(phone.id, server.files);
            await main.start();
            expect(await until(() => server.node!.connected(main.id))).toBe(true);
            const held = new Outbox(server.files.dir);
            expect(await until(() => held.list().length === 0)).toBe(true);
            expect(main.contacts()).toStrictEqual(['Erika Muster']);
        });

        await it('does not repeat what the main device was doing when it stopped', async () => {
            const { main, laptop } = await pair();
            const id = uuidv7();
            // The note a crash leaves behind.
            mkdirSync(join(main.files.dir, 'running'), { recursive: true });
            writeFileSync(join(main.files.dir, 'running', id), 'save_contract');
            const input = { entityId: 'muster', name: 'Hosting' };
            expect(await failure(laptop.run('save_contract', input, { id }))).toContain('interrupted');
            expect(main.journal().map((row) => row.status)).toStrictEqual(['rejected']);
        });

        await it('makes the shown changes its own when the device takes over', async () => {
            const { main, laptop } = await pair();
            await main.stop();
            await save(laptop, 'Offline erfasst');
            await laptop.stop();
            withStoreWrites(() => becomeMainDevice(laptop.files, laptop.sources.ledgerPath));
            expect(laptop.pending.length).toBe(0);
            expect(laptop.journal().map((row) => row.status)).toStrictEqual(['accepted']);
            expect(laptop.contacts()).toStrictEqual(['Erika Muster', 'Offline erfasst']);
        });

        await it('brings over what a former main device created, and names the rest', async () => {
            const { main, laptop } = await pair();
            await main.stop();
            await laptop.stop();
            becomeMainDevice(laptop.files, laptop.sources.ledgerPath);
            const { id } = await save(main, 'Noch angelegt');
            await save(main, 'Noch angelegt, geändert', { id });
            await save(main, 'Erika geändert', { id: 'c1' });
            await laptop.start();
            await main.start();
            expect(await until(() => main.state.supersededBy !== null)).toBe(true);
            await main.join(laptop);
            expect(await until(() => laptop.contacts().length === 2)).toBe(true);
            expect(await until(() => main.pending.length === 1)).toBe(true);
            expect(laptop.contacts()).toStrictEqual(['Erika Muster', 'Noch angelegt, geändert']);
            expect(main.pending[0].state).toBe('not-shared');
        });

        await it('lets no other device ask for what needs the person at the main device', async () => {
            const { main, laptop } = await pair();
            const { onCopy, approval } = CATALOG.lock_period;
            expect(onCopy).toBe(undefined);
            expect(approval).toBe(true);
            const finalize = { entityId: 'muster', id: 'x' };
            const asked = laptop.run('finalize_outgoing_invoice', finalize, { origin: 'assistant' });
            expect(await failure(asked)).toBe('not-main');
            expect(main.journal().length).toBe(0);
        });
    });

    await describe('a change on its way', async () => {
        await it('stays settled when the state that shows it was faster than the answer', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'steuer-answer-'));
            const ledgerPath = join(dir, 'ledger.db');
            const id = uuidv7();
            const command = {
                id,
                device: 'phone',
                epoch: 0,
                action: 'x',
                schema: 1,
                input: {},
                origin: 'cli' as const,
            };
            const outbox = new Outbox(dir);
            writeVaultState({ ...ALONE, role: 'client', vaultId: 'v', mainId: 'main' }, vaultStatePath(dir));
            outbox.put({
                envelope: command,
                vaultId: 'v',
                from: null,
                kind: 'live',
                touches: [],
                dependsOn: [],
                state: 'queued',
                answer: null,
            });
            let answered = false;
            const channel = {
                device: { id: 'main', name: 'main' },
                sendBlob: async () => undefined,
                request: async () => {
                    const db = openLedger(ledgerPath);
                    migrate(db);
                    const at = new Date().toISOString();
                    withStoreWrites(() =>
                        appendCommand(db, { ...command, createdAt: at, status: 'accepted', answer: 'done' }, at),
                    );
                    db.close();
                    await exchange.settle();
                    expect(outbox.get(id)?.state).toBe('settled');
                    answered = true;
                    return { status: 'accepted', answer: 'done' };
                },
            };
            const exchange: CommandExchange = new CommandExchange({
                dir,
                ledgerPath: () => ledgerPath,
                target: () => (answered ? null : (channel as never)),
                action: () => undefined,
                revoked: () => false,
                identity: () => {
                    throw new Error('not needed');
                },
                changed: () => undefined,
                log: () => undefined,
            });
            try {
                expect(await until(() => answered)).toBe(true);
                // Long enough for the answer to be written down.
                await new Promise((resolve) => setTimeout(resolve, 300));
                expect(outbox.get(id)?.state).toBe('settled');
            } finally {
                exchange.stop();
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('carries bytes', async () => {
            const back = unpackChange(packChange({ a: { file: new Uint8Array([0, 255, 7]) } })) as {
                a: { file: Uint8Array };
            };
            expect(back.a.file instanceof Uint8Array).toBe(true);
            expect([...back.a.file]).toStrictEqual([0, 255, 7]);
        });

        await it('builds on another one only when it names the same row', async () => {
            const entry = (id: string, touches: string[]) => ({ envelope: { id }, touches }) as never;
            const open = [entry('one', ['c_1']), entry('two', ['c_2'])];
            expect(buildsOn(open, { id: 'c_1', name: 'c_2 im Text' })).toStrictEqual(['one']);
            expect(buildsOn(open, { input: { contactId: 'c_2' } })).toStrictEqual(['two']);
        });

        await it('never lets a write with a secret or for the person alone leave the device', async () => {
            const sent = Object.values(CATALOG).filter((a) => a.onCopy === 'live' || a.onCopy === 'offline');
            expect(sent.length).toBeGreaterThan(50);
            expect(sent.filter((a) => a.personOnly || a.neverUnattended).length).toBe(0);
            for (const name of ['sign_off_filing', 'lock_period', 'restore_backup', 'sync_transactions'])
                expect(CATALOG[name].onCopy).toBe(undefined);
            const offline = sent.filter((a) => a.onCopy === 'offline').map((a) => a.name);
            expect(sent.filter((a) => a.mayWait).map((a) => a.name)).toStrictEqual(['store_receipt']);
            expect(offline.sort()).toStrictEqual([
                'add_time_entry',
                'assign_time_project',
                'delete_outgoing_invoice_draft',
                'remove_contact',
                'remove_time_entry',
                'save_contact',
                'save_outgoing_invoice_draft',
                'start_tracking',
                'stop_tracking',
                'update_time_entry',
            ]);
        });
    });
};

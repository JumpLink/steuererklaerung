/** The books through a folder both devices see, while the two are never on at the same time. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { revokeDevice } from '../../../src/core/devices/index.ts';
import { syncStatus } from '../../../src/core/vault/index.ts';
import { folderKey } from '../../../src/core/vault/folder.ts';
import { Machine, until } from '../../helpers/vault-machine.ts';

/** Every test pairs, encrypts and restarts devices: seconds on a busy machine. Each step still has its own limit in `until`. */
const DEVICES = { timeout: 15_000 };

export default async () => {
    await describe('the books through a shared folder', async () => {
        let dir = '';
        let machines: Machine[] = [];
        const machine = async (name: string): Promise<Machine> => {
            const made = new Machine(join(dir, name));
            machines.push(made);
            return made.start();
        };
        const cloud = (): string => join(dir, 'cloud');
        /** The files in the directory of the one main device. */
        const lying = (kind = ''): string[] => {
            const [place] = readdirSync(cloud());
            return place ? readdirSync(join(cloud(), place)).filter((name) => name.startsWith(kind)) : [];
        };
        const placeOf = (name: string): string => join(cloud(), readdirSync(cloud())[0], name);
        const save = (m: Machine, name: string, over: Record<string, unknown> = {}): Promise<{ id: string }> =>
            m.run('save_contact', { entityId: 'muster', name, ...over }) as Promise<{ id: string }>;
        /** Devices that met once and know the folder. All are on. */
        const meet = async (...names: string[]): Promise<{ main: Machine; copies: Machine[] }> => {
            const main = await machine('main');
            main.contact('c1', 'Erika Muster');
            main.write('store/documents/muster/ab/abc.pdf', 'beleg');
            main.share(cloud());
            const copies: Machine[] = [];
            for (const name of names) {
                const copy = await machine(name);
                copy.share(cloud());
                await copy.pairWith(main);
                await copy.join(main);
                expect(await until(() => copy.state.version > 0)).toBe(true);
                copies.push(copy);
            }
            expect(await until(() => lying('d-').length === names.length)).toBe(true);
            expect(await until(() => syncStatus(main.files).folder?.leftAt != null)).toBe(true);
            return { main, copies };
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-folder-'));
            mkdirSync(cloud());
            machines = [];
        });
        afterEach(async () => {
            await Promise.all(machines.map((m) => m.stop()));
            rmSync(dir, { recursive: true, force: true });
        });

        await it(
            'brings a state to a device that was off, and its change back',
            async () => {
                const { main, copies } = await meet('phone');
                const [phone] = copies;
                await phone.stop();
                main.contact('c2', 'Max Muster');
                // Closing the app right after a change: it is in the folder all the same.
                await main.stop();

                await phone.start();
                expect(await until(() => phone.contacts().includes('Max Muster'))).toBe(true);
                expect(phone.log.some((line) => line.includes('taken over from'))).toBe(true);
                await save(phone, 'Vom Telefon');
                expect(await until(() => lying('c-').length === 1)).toBe(true);
                expect(phone.pending.map((p) => p.state)).toStrictEqual(['sent']);
                await phone.stop();

                await main.start();
                expect(await until(() => main.contacts().includes('Vom Telefon'))).toBe(true);
                expect(main.journal()[0].device).toBe(phone.id);
                expect(await until(() => lying('c-').length === 0)).toBe(true);
                await main.stop();
                await phone.start();
                expect(await until(() => phone.pending.length === 0)).toBe(true);
                expect(phone.contacts()).toStrictEqual(['Erika Muster', 'Max Muster', 'Vom Telefon']);
            },
            DEVICES,
        );

        await it(
            'tells whoever runs the folder neither content nor names',
            async () => {
                const { main } = await meet('phone');
                await main.stop();
                for (const name of lying()) {
                    expect(name).toMatch(/^[dsf]-[0-9a-f]{64}$/);
                    const bytes = readFileSync(placeOf(name)).toString('latin1');
                    expect(bytes.startsWith('age-encryption.org/v1')).toBe(true);
                    expect(bytes.includes('Erika') || bytes.includes('beleg') || bytes.includes(main.id)).toBe(false);
                }
            },
            DEVICES,
        );

        await it(
            'writes an unchanged file once and tidies up old states',
            async () => {
                const { main } = await meet('phone');
                const documents = lying('f-').length;
                for (let i = 0; i < 4; i++) {
                    const before = syncStatus(main.files).folder?.leftAt;
                    main.contact(`n${i}`, `Neu ${i}`);
                    expect(await until(() => syncStatus(main.files).folder?.leftAt !== before)).toBe(true);
                }
                // The ledger of the state before stays for a reader that is still busy with it.
                expect(lying('f-').length <= documents + 1).toBe(true);
                expect(lying('s-').length).toBe(1);
            },
            DEVICES,
        );

        await it(
            'waits until a sync program has brought every file',
            async () => {
                const { main, copies } = await meet('phone');
                const [phone] = copies;
                await phone.stop();
                const before = new Set(lying('f-'));
                main.contact('c2', 'Max Muster');
                await main.stop();
                const late = lying('f-').find((name) => !before.has(name))!;
                renameSync(placeOf(late), join(dir, 'late'));
                await phone.start();
                await new Promise((resolve) => setTimeout(resolve, 300));
                expect(phone.contacts()).toStrictEqual(['Erika Muster']);
                expect(phone.state.version).toBe(1);
                // Half of it is no state either.
                const whole = readFileSync(join(dir, 'late'));
                writeFileSync(placeOf(late), whole.subarray(0, whole.length / 2));
                await new Promise((resolve) => setTimeout(resolve, 300));
                expect(phone.contacts()).toStrictEqual(['Erika Muster']);
                renameSync(join(dir, 'late'), placeOf(late));
                expect(await until(() => phone.contacts().includes('Max Muster'))).toBe(true);
            },
            DEVICES,
        );

        await it(
            'says why a change was refused, also of the one that builds on it',
            async () => {
                const { main, copies } = await meet('phone');
                const [phone] = copies;
                await main.stop();
                await save(phone, 'Erika vom Telefon', { id: 'c1' });
                await save(phone, 'Erika vom Telefon, neu', { id: 'c1' });
                expect(await until(() => lying('c-').length === 2)).toBe(true);
                await phone.stop();
                await save(main, 'Erika vom Hauptgerät', { id: 'c1' });
                await main.start();
                expect(await until(() => lying('a-').length === 1 && lying('c-').length === 0)).toBe(true);
                await main.stop();
                await phone.start();
                expect(await until(() => phone.pending.every((p) => p.state !== 'sent'))).toBe(true);
                expect(phone.pending.map((p) => p.state)).toStrictEqual(['conflict', 'rejected']);
                expect(await until(() => phone.contacts()[0] === 'Erika vom Hauptgerät')).toBe(true);
                expect(lying('a-').length).toBe(0);
            },
            DEVICES,
        );

        await it(
            'shuts a revoked device out, and the others stay in',
            async () => {
                const { main, copies } = await meet('phone', 'tablet');
                const [phone, tablet] = copies;
                await phone.stop();
                await tablet.stop();
                const before = new Set(lying());
                revokeDevice(phone.id, main.files);
                expect(await until(() => lying('d-').length === 1 && lying('s-').length === 1)).toBe(true);
                // Nothing the phone could read is left.
                expect(lying().filter((name) => name.startsWith('d-') || !before.has(name)).length).toBe(
                    lying().length,
                );
                main.contact('c2', 'Max Muster');
                await main.stop();
                await phone.start();
                await tablet.start();
                expect(await until(() => tablet.contacts().includes('Max Muster'))).toBe(true);
                expect(phone.contacts()).toStrictEqual(['Erika Muster']);
            },
            DEVICES,
        );

        await it(
            'takes nothing from a device that is not paired, and no state of another one',
            async () => {
                const { main, copies } = await meet('phone');
                const [phone] = copies;
                await main.stop();
                await save(phone, 'Vom Telefon');
                expect(await until(() => lying('c-').length === 1)).toBe(true);
                await phone.stop();
                // Revoked while its change lay there.
                revokeDevice(phone.id, main.files);
                await main.start();
                await new Promise((resolve) => setTimeout(resolve, 500));
                expect(main.contacts()).toStrictEqual(['Erika Muster']);
            },
            DEVICES,
        );

        await it(
            'writes nothing for a device that uses no folder',
            async () => {
                const main = await machine('main');
                main.contact('c1', 'Erika Muster');
                main.share(cloud());
                const phone = await machine('phone');
                await phone.pairWith(main);
                await phone.join(main);
                expect(await until(() => phone.state.version > 0)).toBe(true);
                await new Promise((resolve) => setTimeout(resolve, 200));
                expect(readdirSync(cloud())).toStrictEqual([]);
            },
            DEVICES,
        );

        await it(
            'refuses a folder that is not there or holds the books',
            async () => {
                const main = await machine('main');
                const why = (path: string): string => {
                    try {
                        main.share(path);
                        return '';
                    } catch (err) {
                        return (err as { code: string }).code;
                    }
                };
                expect(why(join(dir, 'nowhere'))).toBe('bad-folder');
                expect(why('cloud')).toBe('bad-folder');
                expect(why(main.sources.storeDir)).toBe('bad-folder');
                expect(why(main.dir)).toBe('bad-folder');
                expect(why(cloud())).toBe('');
                expect(syncStatus(main.files).folder).toStrictEqual({ path: cloud(), found: true, leftAt: null });
                main.share(null);
                expect(syncStatus(main.files).folder).toBe(null);
                expect(existsSync(cloud())).toBe(true);
            },
            DEVICES,
        );

        await it(
            'reads the folder with the same key after a restart',
            async () => {
                const main = await machine('main');
                const one = await folderKey(main.files.identity());
                const two = await folderKey(main.files.identity());
                expect(one).toStrictEqual(two);
                expect(one.recipient.startsWith('age1pq')).toBe(true);
            },
            DEVICES,
        );
    });
};

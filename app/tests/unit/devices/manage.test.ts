/** The device list and its files: what a person changes, and what must never be lost. */
import { afterEach, beforeEach, describe, expect, it, vi } from '@gjsify/unit';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { formatPairingUri, generateIdentity, generatePairingSecret } from '@gjsify/peer';

import {
    DeviceError,
    DeviceFiles,
    devicesAppId,
    listDevices,
    pairWithCode,
    revokeDevice,
    storePairedDevice,
    updateDevice,
    type DeviceErrorCode,
} from '../../../src/core/devices/index.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { secretFieldsOf } from '../../../src/core/commands/catalog/risks.ts';
import { mayBeGenerated } from '../../../src/frontends/mcp/catalog-tools.ts';

const mode = (path: string): number => statSync(path).mode & 0o777;

export default async () => {
    await describe('the paired devices', async () => {
        let dir = '';
        let files: DeviceFiles;

        const paired = (id: string, name: string): void =>
            storePairedDevice(
                {
                    id,
                    name,
                    fingerprint: id.padEnd(64, '0'),
                    publicKey: 'a2V5',
                    rights: [],
                    addedAt: 1,
                    addresses: ['10.0.0.1:47620'],
                },
                files,
            );

        const codeOf = async (run: () => unknown): Promise<DeviceErrorCode | null> => {
            try {
                await run();
                return null;
            } catch (err) {
                if (err instanceof DeviceError) return err.code;
                throw err;
            }
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-devices-'));
            files = new DeviceFiles(join(dir, 'devices'), undefined);
        });

        afterEach(async () => {
            vi.unstubAllEnvs();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('lists nothing on a fresh instance, and makes no keys for it', async () => {
            expect(listDevices(files)).toStrictEqual({ self: null, nodeRunning: false, devices: [] });
            expect(existsSync(files.identityFile)).toBe(false);
        });

        await it('keeps the keys and the list private', async () => {
            files.identity();
            paired('abc1', 'Phone');
            expect(mode(files.identityFile)).toBe(0o600);
            expect(mode(files.listFile)).toBe(0o600);
            expect(mode(join(dir, 'devices'))).toBe(0o700);
            // No lock and no half-written file stays behind.
            expect(readdirSync(join(dir, 'devices')).sort()).toStrictEqual(['devices.json', 'identity.json']);
        });

        await it('takes the key file a headless instance names', async () => {
            const keyFile = join(dir, 'credential.json');
            const named = new DeviceFiles(join(dir, 'devices'), keyFile);
            const id = named.identity().deviceId;
            expect(existsSync(keyFile)).toBe(true);
            expect(listDevices(named).self?.id).toBe(id);
        });

        await it('shows no key material', async () => {
            files.identity();
            paired('abc1', 'Phone');
            const text = JSON.stringify(listDevices(files));
            expect(text.includes('PRIVATE')).toBe(false);
            expect(text.includes('publicKey')).toBe(false);
        });

        await it('renames a device and changes its addresses', async () => {
            paired('abc1', 'Phone');
            const changed = updateDevice('Phone', { name: ' Pixel ', addAddress: 'vpn.example:47620' }, files);
            expect(changed).toStrictEqual({
                id: 'abc1',
                name: 'Pixel',
                addresses: ['10.0.0.1:47620', 'vpn.example:47620'],
            });
            updateDevice('abc1', { removeAddress: '10.0.0.1:47620' }, files);
            expect(listDevices(files).devices[0].addresses).toStrictEqual(['vpn.example:47620']);
        });

        await it('refuses an empty name and a bad address, and changes nothing', async () => {
            paired('abc1', 'Phone');
            const before = readFileSync(files.listFile, 'utf-8');
            expect(await codeOf(() => updateDevice('abc1', { name: ' ' }, files))).toBe('empty-name');
            for (const address of ['nohost', 'host:0', 'host:70000', 'a b:1', '::1:47620']) {
                expect(await codeOf(() => updateDevice('abc1', { addAddress: address }, files))).toBe('bad-address');
            }
            expect(readFileSync(files.listFile, 'utf-8')).toBe(before);
        });

        await it('finds a device by a unique start of its id, never by a guess', async () => {
            paired('abcdef1', 'Phone');
            paired('abcdef2', 'Phone');
            paired('xyzxyz3', 'Tablet');
            expect(updateDevice('xyzxyz', {}, files).id).toBe('xyzxyz3');
            expect(await codeOf(() => revokeDevice('abcdef', files))).toBe('ambiguous-device');
            // Too short to mean an id.
            expect(await codeOf(() => revokeDevice('xyz', files))).toBe('unknown-device');
            expect(await codeOf(() => revokeDevice('Phone', files))).toBe('ambiguous-device');
            expect(await codeOf(() => revokeDevice('', files))).toBe('unknown-device');
        });

        await it('refuses a query that is the name of one device and the id of another', async () => {
            paired('laptop7', 'Phone');
            paired('xyzxyz3', 'laptop');
            expect(await codeOf(() => revokeDevice('laptop', files))).toBe('ambiguous-device');
            expect(listDevices(files).devices.some((d) => d.revoked)).toBe(false);
            expect(revokeDevice('laptop7', files).id).toBe('laptop7');
        });

        await it('stores a name without anything a terminal would act on', async () => {
            paired('abc1', '\u001b[2JPhone\u202e\n' + 'x'.repeat(200));
            const { name } = listDevices(files).devices[0];
            expect(name.startsWith('[2JPhonexxx')).toBe(true);
            expect(name.length).toBe(64);
            paired('abc1', '\u0007');
            expect(listDevices(files).devices[0].name).toBe('unnamed device');
        });

        await it('keeps a revoked device in the list', async () => {
            paired('abc1', 'Phone');
            revokeDevice('abc1', files);
            const [device] = listDevices(files).devices;
            expect(device.revoked).toBe(true);
            expect(device.connected).toBe(false);
        });

        await it('never writes over a list it cannot read', async () => {
            paired('abc1', 'Phone');
            writeFileSync(files.listFile, '{ broken');
            expect(await codeOf(() => paired('abd2', 'Tablet'))).toBe('list-unreadable');
            expect(await codeOf(() => listDevices(files))).toBe('list-unreadable');
            expect(readFileSync(files.listFile, 'utf-8')).toBe('{ broken');
        });

        await it('does not trust a presence file whose node is gone', async () => {
            paired('abc1', 'Phone');
            const seen = { id: 'abc1', connected: true, lastSeen: 1_000_000, appVersion: '0.1.9' };
            files.writePresence([seen]);
            expect(listDevices(files).devices[0].connected).toBe(true);
            files.writePresence([seen], Date.now() - 60_000);
            const overview = listDevices(files);
            expect(overview.nodeRunning).toBe(false);
            expect(overview.devices[0].connected).toBe(false);
            expect(overview.devices[0].lastSeen).toBe(new Date(1_000_000).toISOString());
        });

        await it('refuses a code that is none, that is its own, or that belongs to another app', async () => {
            const other = generateIdentity();
            const own = files.identity();
            const code = (app: string, id: string): string =>
                formatPairingUri({
                    app,
                    id,
                    fingerprint: other.fingerprint,
                    secret: generatePairingSecret(),
                    name: 'Other',
                    addresses: ['127.0.0.1:1'],
                });
            expect(await codeOf(() => pairWithCode('hello', files))).toBe('bad-code');
            expect(await codeOf(() => pairWithCode(code('eu.jumplink.Lotsman', other.deviceId), files))).toBe(
                'other-app',
            );
            expect(await codeOf(() => pairWithCode(code(devicesAppId(), own.deviceId), files))).toBe('own-code');
            expect(await codeOf(() => pairWithCode(code(devicesAppId(), other.deviceId), files))).toBe(
                'pairing-failed',
            );
            expect(listDevices(files).devices).toStrictEqual([]);
        });

        await it('gives the demo a channel of its own', async () => {
            const real = devicesAppId();
            vi.stubEnv('STEUER_DEMO', '1');
            expect(devicesAppId()).not.toBe(real);
        });
    });

    await describe('the device actions', async () => {
        await it('leaves every write to the person', async () => {
            const steps = ['join_device', 'become_main_device', 'set_shared_folder'];
            for (const name of ['pair_device', 'update_device', 'revoke_device', ...steps]) {
                expect(CATALOG[name].personOnly).toBe(true);
                expect(mayBeGenerated(name)).toBe(false);
            }
            expect(mayBeGenerated('list_devices')).toBe(true);
        });

        await it('treats the pairing code as a secret, so neither a flag nor the journal carries it', async () => {
            expect(secretFieldsOf('pair_device')).toStrictEqual(['pairingSecret']);
        });
    });
};

/** Two device nodes over loopback: pairing, connecting, revoking. No announcements leave the machine. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { formatPairingUri, parsePairingUri } from '@gjsify/peer';

import {
    type DeviceError,
    DeviceFiles,
    DeviceNode,
    listDevices,
    pairWithCode,
    parseHello,
    revokeDevice,
} from '../../../src/core/devices/index.ts';

/** Wait until `check` holds; false after five seconds. */
async function until(check: () => boolean): Promise<boolean> {
    for (let i = 0; i < 100; i++) {
        if (check()) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return check();
}

export default async () => {
    await describe('the device node', async () => {
        let dir = '';
        let server: DeviceFiles;
        let laptop: DeviceFiles;
        const nodes: DeviceNode[] = [];

        const node = async (files: DeviceFiles, version: string): Promise<DeviceNode> => {
            const made = new DeviceNode({
                files,
                appVersion: version,
                port: 0,
                host: '127.0.0.1',
                addresses: (port) => [`127.0.0.1:${port}`],
                beacon: false,
                link: { baseDelayMs: 50, watch: async () => () => undefined },
                refreshMs: 50,
            });
            nodes.push(made);
            await made.start();
            return made;
        };

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-node-'));
            server = new DeviceFiles(join(dir, 'server'), undefined);
            laptop = new DeviceFiles(join(dir, 'laptop'), undefined);
        });

        afterEach(async () => {
            for (const made of nodes.splice(0)) await made.stop();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('pairs with the shown code, connects, and closes the channel on revocation', async () => {
            const a = await node(server, '1.0.0');
            const offer = a.openPairing();
            const known = await pairWithCode(offer.uri, laptop);
            expect(known.id).toBe(a.deviceId);
            expect((await offer.done)?.id).toBe(laptop.identity().deviceId);

            const b = await node(laptop, '2.0.0');
            expect(await until(() => a.connected(b.deviceId) && b.connected(a.deviceId))).toBe(true);
            expect(await until(() => a.helloOf(b.deviceId)?.appVersion === '2.0.0')).toBe(true);
            expect(await until(() => listDevices(laptop).devices[0].appVersion === '1.0.0')).toBe(true);
            expect(listDevices(laptop).devices[0].connected).toBe(true);

            // Another process revokes it: the running node follows the file.
            revokeDevice(b.deviceId, server);
            expect(await until(() => !a.connected(b.deviceId))).toBe(true);
            await new Promise((resolve) => setTimeout(resolve, 300));
            expect(a.connected(b.deviceId)).toBe(false);
            expect(listDevices(server).devices[0].connected).toBe(false);
        });

        await it('uses a code once', async () => {
            const a = await node(server, '1.0.0');
            const offer = a.openPairing();
            await pairWithCode(offer.uri, laptop);
            await offer.done;
            const third = new DeviceFiles(join(dir, 'third'), undefined);
            let failed = false;
            await pairWithCode(offer.uri, third).catch(() => (failed = true));
            expect(failed).toBe(true);
            expect(listDevices(server).devices.length).toBe(1);
            expect(listDevices(third).devices.length).toBe(0);
        });

        await it('refuses a wrong secret and pairs nobody', async () => {
            const a = await node(server, '1.0.0');
            const offer = a.openPairing();
            const forged = formatPairingUri({ ...parsePairingUri(offer.uri), secret: new Uint8Array(16) });
            for (let i = 0; i < 3; i++) await pairWithCode(forged, laptop).catch(() => undefined);
            // Three wrong tries burn the code, and the offer ends without a device.
            expect(await offer.done).toBe(null);
            expect(listDevices(server).devices.length).toBe(0);
            expect(listDevices(laptop).devices.length).toBe(0);
        });

        await it('lets nobody in after the code was cancelled, and shows a new one', async () => {
            const a = await node(server, '1.0.0');
            const offer = a.openPairing();
            let code = '';
            try {
                a.openPairing();
            } catch (err) {
                code = (err as DeviceError).code;
            }
            expect(code).toBe('pairing-open');
            offer.cancel();
            expect(await offer.done).toBe(null);
            let failed = false;
            await pairWithCode(offer.uri, laptop).catch(() => (failed = true));
            expect(failed).toBe(true);
            expect(a.openPairing().uri).not.toBe(offer.uri);
        });

        await it('runs once per data directory and frees it when it stops', async () => {
            const a = await node(server, '1.0.0');
            let code = '';
            await new DeviceNode({ files: server, appVersion: '1', port: 0, host: '127.0.0.1', beacon: false })
                .start()
                .catch((err: DeviceError) => (code = err.code));
            expect(code).toBe('node-running');
            expect(existsSync(server.nodeLock)).toBe(true);
            await a.stop();
            expect(existsSync(server.nodeLock)).toBe(false);
            await node(server, '1.0.0');
        });

        await it('takes only a well-formed hello', async () => {
            expect(parseHello({ protocol: 1, appVersion: '1', ledgerSchema: 29 })?.ledgerSchema).toBe(29);
            for (const bad of [null, 'x', {}, { protocol: '1', appVersion: '1', ledgerSchema: 29 }]) {
                expect(parseHello(bad)).toBe(null);
            }
        });
    });
};

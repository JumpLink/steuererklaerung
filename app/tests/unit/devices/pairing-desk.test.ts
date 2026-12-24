/** Asking the running node for a pairing code from another process: the two only share the directory. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    type DeviceError,
    DeviceFiles,
    DeviceNode,
    listDevices,
    pairWithCode,
    requestPairing,
} from '../../../src/core/devices/index.ts';

const codeOf = async (work: Promise<unknown>): Promise<string> =>
    work.then(
        () => 'no error',
        (err: DeviceError) => err.code,
    );

/**
 * Client and server share this process, so a dial can block both for seconds while the client waits
 * for the server's session ticket (gjsify/gjsify#2868).
 */
const DIALS = { timeout: 15_000 };

export default async () => {
    await describe('a pairing code asked for from another process', async () => {
        let dir = '';
        let server: DeviceFiles;
        let other: DeviceFiles;
        let laptop: DeviceFiles;
        let node: DeviceNode;

        beforeEach(async () => {
            dir = mkdtempSync(join(tmpdir(), 'steuer-desk-'));
            server = new DeviceFiles(join(dir, 'server'), undefined);
            other = new DeviceFiles(join(dir, 'server'), undefined);
            laptop = new DeviceFiles(join(dir, 'laptop'), undefined);
            node = new DeviceNode({
                files: server,
                appVersion: '1.0.0',
                port: 0,
                host: '127.0.0.1',
                addresses: (port) => [`127.0.0.1:${port}`],
                beacon: false,
                refreshMs: 50,
            });
            await node.start();
        });

        afterEach(async () => {
            await node.stop();
            rmSync(dir, { recursive: true, force: true });
        });

        await it('shows the code of the node, says who paired, and leaves nothing behind', async () => {
            const request = requestPairing(other);
            const { uri, expiresAt } = await request.code;
            expect(expiresAt.getTime() > Date.now()).toBe(true);
            expect(statSync(server.pairingFile).mode & 0o077).toBe(0);
            await pairWithCode(uri, laptop);
            expect((await request.done)?.id).toBe(laptop.identity().deviceId);
            expect(existsSync(server.pairingFile)).toBe(false);
            expect(listDevices(server).devices.length).toBe(1);
        });

        await it(
            'takes the code back when whoever asked leaves',
            async () => {
                const request = requestPairing(other);
                const { uri } = await request.code;
                request.cancel();
                expect(await request.done).toBe(null);
                // The node looks twice a second.
                await new Promise((resolve) => setTimeout(resolve, 700));
                expect(await codeOf(pairWithCode(uri, laptop))).toBe('pairing-failed');
                expect(listDevices(server).devices.length).toBe(0);
                // And the next one gets a new code.
                const again = requestPairing(other);
                expect((await again.code).uri === uri).toBe(false);
                again.cancel();
            },
            DIALS,
        );

        await it('shows one code at a time', async () => {
            const request = requestPairing(other);
            await request.code;
            expect(await codeOf(Promise.resolve().then(() => requestPairing(server)))).toBe('pairing-open');
            request.cancel();
        });

        await it('ignores a request from before the node started', async () => {
            const old = { state: 'wanted', id: 'old', at: Date.now() - 60_000 };
            writeFileSync(server.pairingFile, JSON.stringify(old));
            await new Promise((resolve) => setTimeout(resolve, 700));
            expect(JSON.parse(readFileSync(server.pairingFile, 'utf-8')).state).toBe('wanted');
            // Nor does it block a new one.
            const request = requestPairing(other);
            await request.code;
            request.cancel();
        });

        await it('says at once that nobody runs the node after it stopped', async () => {
            expect(listDevices(other).nodeRunning).toBe(true);
            await node.stop();
            expect(listDevices(other).nodeRunning).toBe(false);
        });
    });
};

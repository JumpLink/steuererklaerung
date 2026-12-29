/** Two device nodes over loopback: pairing, connecting, revoking. No announcements leave the machine. */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type TLSSocket } from 'node:tls';

import { channelPath, createPairRequest, formatPairingUri, parsePairingUri } from '@gjsify/peer';

import {
    type DeviceError,
    DeviceFiles,
    DeviceNode,
    devicesAppId,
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

/** A device that stops in the middle of connecting: TLS is up, the next step waits for the test. */
async function dial(port: number, files: DeviceFiles): Promise<TLSSocket> {
    const me = files.identity();
    const socket = connect({
        host: '127.0.0.1',
        port,
        key: me.privateKey,
        cert: me.certificate,
        rejectUnauthorized: false,
    });
    socket.on('error', () => undefined);
    await new Promise<void>((resolve) => socket.once('secureConnect', () => resolve()));
    // The listener looks the certificate up as soon as its side of the handshake is done.
    await new Promise((resolve) => setTimeout(resolve, 200));
    return socket;
}

/** Ask for the WebSocket and wait for the answer; false when the connection was closed instead. */
function upgrade(socket: TLSSocket): Promise<boolean> {
    // The other side may have closed already; then no event comes any more.
    if (socket.destroyed || socket.readableEnded) return Promise.resolve(false);
    const answer = new Promise<boolean>((resolve) => {
        socket.once('data', (data: Uint8Array) => resolve(new TextDecoder().decode(data).includes(' 101 ')));
        socket.once('end', () => resolve(false));
        socket.once('close', () => resolve(false));
    });
    socket.write(
        `GET ${channelPath(devicesAppId())} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n` +
            'Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
    );
    return answer;
}

/** One masked text frame, as a WebSocket client sends it (the mask is zero, so the text stays). */
function textFrame(text: string): Uint8Array {
    const body = new TextEncoder().encode(text);
    return new Uint8Array([0x81, 0x80 | 126, body.length >> 8, body.length & 0xff, 0, 0, 0, 0, ...body]);
}

/**
 * Client and server share this process, so a dial can block both for seconds while the client waits
 * for the server's session ticket (gjsify/gjsify#2868).
 */
const DIALS = { timeout: 15_000 };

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

        await it('offers the one address it listens on', async () => {
            const a = new DeviceNode({ appVersion: '1.0.0', files: server, host: '127.0.0.1', port: 0, beacon: false });
            nodes.push(a);
            await a.start();
            await pairWithCode(a.openPairing().uri, laptop);
            expect(listDevices(laptop).devices[0].addresses).toStrictEqual([`127.0.0.1:${a.port}`]);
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

        await it('takes a code whose first letter a phone made a capital', async () => {
            const a = await node(server, '1.0.0');
            const offer = a.openPairing();
            const known = await pairWithCode(` G${offer.uri.slice(1)}`, laptop);
            expect(known.id).toBe(a.deviceId);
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

        await it(
            'pairs nobody who was already connected when the code was cancelled',
            async () => {
                // The same steps with the code still open do pair, so the refusal below is the cancellation's.
                for (const cancelled of [false, true]) {
                    const files = new DeviceFiles(join(dir, `early-${cancelled}`), undefined);
                    const a = await node(new DeviceFiles(join(dir, `shower-${cancelled}`), undefined), '1.0.0');
                    const offer = a.openPairing();
                    const socket = await dial(a.port, files);
                    expect(await upgrade(socket)).toBe(true);
                    if (cancelled) offer.cancel();
                    const request = createPairRequest(
                        parsePairingUri(offer.uri),
                        files.identity().fingerprint,
                        'Early',
                    );
                    // Padded, because the frame helper writes the 16-bit length form.
                    socket.write(textFrame(JSON.stringify({ t: 'pair', ...request, pad: ' '.repeat(126) })));
                    expect((await offer.done)?.name ?? null).toBe(cancelled ? null : 'Early');
                    await new Promise((resolve) => setTimeout(resolve, 300));
                    const shower = new DeviceFiles(join(dir, `shower-${cancelled}`), undefined);
                    expect(listDevices(shower).devices.length).toBe(cancelled ? 0 : 1);
                    socket.destroy();
                }
            },
            DIALS,
        );

        await it(
            'opens no channel for a device revoked while it was connecting',
            async () => {
                const a = await node(server, '1.0.0');
                await pairWithCode(a.openPairing().uri, laptop);
                const id = laptop.identity().deviceId;
                const socket = await dial(a.port, laptop);
                revokeDevice(id, server);
                await new Promise((resolve) => setTimeout(resolve, 300));
                await upgrade(socket);
                expect(await until(() => !a.connected(id))).toBe(true);
                expect(a.helloOf(id)).toBe(undefined);
                expect(await until(() => socket.destroyed || socket.readableEnded)).toBe(true);
            },
            DIALS,
        );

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
            for (const bad of [
                null,
                'x',
                {},
                { protocol: '1', appVersion: '1', ledgerSchema: 29 },
                { protocol: 1, appVersion: '1\u001b[2J', ledgerSchema: 29 },
            ]) {
                expect(parseHello(bad)).toBe(null);
            }
        });
    });
};

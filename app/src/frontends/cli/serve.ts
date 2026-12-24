import type { CommandModule } from 'yargs';

import { DEVICE_PORT, DeviceFiles, listDevices, requestPairing } from '../../core/devices/index.ts';
import { renderQrTerminal } from '../../core/lib/sepa-qr.ts';
import { startInstance, syncStatus } from '../../core/vault/index.ts';
import { APP_VERSION } from '../desktop/constants.ts';

/** Show a pairing code of the running node and wait for the device, the expiry or the end of the process. */
async function pair(): Promise<void> {
    const request = requestPairing(new DeviceFiles());
    process.once('SIGINT', request.cancel);
    process.once('SIGTERM', request.cancel);
    const { uri, expiresAt } = await request.code;
    console.log(await renderQrTerminal(uri));
    console.log(uri);
    console.log(`\nPair the other device with this code before ${expiresAt.toLocaleTimeString()}.`);
    const device = await request.done;
    console.log(device ? `Paired with ${device.name} (${device.id}).` : 'The pairing code ended without a device.');
}

export const serveCommand: CommandModule = {
    command: 'serve',
    describe: 'Run this instance without a window, so its paired devices can connect to it',
    builder: (y) =>
        y
            .option('pair', {
                type: 'boolean',
                default: false,
                describe: 'Show a pairing code for a new device, also while the instance runs already',
            })
            .option('port', { type: 'number', default: DEVICE_PORT, describe: 'Port to listen on (0: any free one)' })
            .option('host', { type: 'string', default: '0.0.0.0', describe: 'Address to listen on' }),
    handler: async (argv) => {
        const args = argv as Record<string, unknown>;
        // The app or a service runs already: only show its code.
        if (args.pair && listDevices().nodeRunning) return pair();
        const node = await startInstance({
            appVersion: APP_VERSION,
            port: args.port as number,
            host: args.host as string,
            log: (line) => console.error(`[devices] ${line}`),
        });
        const shutdown = (): void => void node.stop().finally(() => process.exit(0));
        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);
        console.log(`Device ${node.deviceId} listens on port ${node.port} (role: ${syncStatus().role}).`);
        if (args.pair) {
            // Without a device the instance keeps running; the reason is all there is to say.
            await pair().catch((err: unknown) => console.error(err instanceof Error ? err.message : err));
        }
        // The GLib loop (main.ts) keeps the node alive; a signal ends it.
        await new Promise(() => undefined);
    },
};

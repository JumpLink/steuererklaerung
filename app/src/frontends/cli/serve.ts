import type { CommandModule } from 'yargs';

import { DEVICE_PORT, type DeviceNode } from '../../core/devices/index.ts';
import { renderQrTerminal } from '../../core/lib/sepa-qr.ts';
import { startInstance, syncStatus } from '../../core/vault/index.ts';
import { APP_VERSION } from '../desktop/constants.ts';

/** Show a pairing code and wait for the device, the expiry or the end of the process. */
async function pair(node: DeviceNode): Promise<void> {
    const offer = node.openPairing();
    console.log(await renderQrTerminal(offer.uri));
    console.log(offer.uri);
    console.log(`\nPair the other device with this code before ${offer.expiresAt.toLocaleTimeString()}.`);
    const device = await offer.done;
    console.log(device ? `Paired with ${device.name} (${device.id}).` : 'The pairing code ended without a device.');
}

export const serveCommand: CommandModule = {
    command: 'serve',
    describe: 'Run this instance without a window, so its paired devices can connect to it',
    builder: (y) =>
        y
            .option('pair', { type: 'boolean', default: false, describe: 'Show a pairing code for a new device' })
            .option('port', { type: 'number', default: DEVICE_PORT, describe: 'Port to listen on (0: any free one)' })
            .option('host', { type: 'string', default: '0.0.0.0', describe: 'Address to listen on' }),
    handler: async (argv) => {
        const args = argv as Record<string, unknown>;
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
        if (args.pair) await pair(node);
        // The GLib loop (main.ts) keeps the node alive; a signal ends it.
        await new Promise(() => undefined);
    },
};

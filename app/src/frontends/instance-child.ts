/**
 * The device node as a child of the window (`<app> --internal-instance`).
 *
 * It is the instance `steuer serve` runs, in a process of its own: packing a state hashes every
 * document, which would stop the window from drawing. It lives as long as the window. The window
 * holds the other end of its stdin, so the child also ends when the window crashes.
 */

import { DEVICE_PORT, DeviceError } from '../core/devices/index.ts';
import { startInstance, type InstanceOptions } from '../core/vault/index.ts';

/** The child ended because another process (`steuer serve`) runs the node already. */
export const EXIT_NODE_RUNNING = 3;

const isPortTaken = (err: unknown): boolean => (err as NodeJS.ErrnoException | null)?.code === 'EADDRINUSE';

/** Run the instance until `over`. Answers with the exit status, whether that ends a process or not. */
export async function runInstance(appVersion: string, over: Promise<void>): Promise<number> {
    const options: InstanceOptions = { appVersion, log: (line) => console.error(`[devices] ${line}`) };
    try {
        const node = await startInstance(options).catch((err: unknown) => {
            if (!isPortTaken(err)) throw err;
            // Another instance on this computer, such as the demo, has it. The others find this one
            // by its announcement, and it dials them itself.
            console.error(`[devices] port ${DEVICE_PORT} is taken, using another one`);
            return startInstance({ ...options, port: 0 });
        });
        await over;
        await node.stop();
        return 0;
    } catch (err) {
        if (err instanceof DeviceError && err.code === 'node-running') return EXIT_NODE_RUNNING;
        console.error(`[devices] ${err instanceof Error ? err.message : err}`);
        return 1;
    }
}

export function runInstanceChild(appVersion: string): Promise<number> {
    // Listening before the start, or a window that closes meanwhile would leave the child behind.
    const parentGone = new Promise<void>((resolve) => {
        process.stdin.once('end', resolve);
        process.stdin.once('close', resolve);
        process.stdin.resume();
        process.once('SIGTERM', () => resolve());
    });
    return runInstance(appVersion, parentGone);
}

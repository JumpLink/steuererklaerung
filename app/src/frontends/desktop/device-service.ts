/**
 * Runs the device node for the window: starts it (`device-node.ts`) while there is a paired device or
 * the person pairs one, and starts it again when it ends. With no paired device nothing listens. When
 * `steuer serve` runs the node of this data directory already, the window uses that one.
 */

import GLib from '@girs/glib-2.0';

import { DeviceFiles, listDevices, requestPairing, type PairingRequest } from '../../core/devices/index.ts';
import { syncStatus } from '../../core/vault/index.ts';
import { EXIT_NODE_RUNNING } from '../instance-child.ts';
import { startNode, type RunningNode } from './device-node.ts';

const CHECK_SECONDS = 15;
/** How long closing the window waits for the node to say goodbye to the other devices. */
const STOP_GRACE_MS = 3_000;

export class DeviceService {
    readonly #files: DeviceFiles;
    #node: RunningNode | null = null;
    #timer = 0;
    #pairing = 0;
    #stopped = false;

    constructor(files: DeviceFiles = new DeviceFiles()) {
        this.#files = files;
    }

    start(): void {
        this.check();
        this.#timer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, CHECK_SECONDS, () => {
            this.check();
            return GLib.SOURCE_CONTINUE;
        });
    }

    /** Start or stop the node, whichever the list of devices asks for. */
    check(): void {
        if (this.#stopped) return;
        let wanted = this.#pairing > 0;
        try {
            const { devices, nodeRunning } = listDevices(this.#files);
            wanted ||= devices.some((device) => !device.revoked);
            // What waited for a main device that is gone runs here once this device is the main one.
            wanted ||= syncStatus(this.#files).pendingChanges > 0;
            if (!this.#node && nodeRunning) return;
        } catch (err) {
            // An unreadable list: the settings page says so, and nothing is started on a guess.
            console.error(`[devices] ${err instanceof Error ? err.message : err}`);
            return;
        }
        if (wanted && !this.#node) this.#run();
        else if (!wanted) this.#end();
    }

    /** Keep the node running while a pairing code is shown. Call the result when it is over. */
    keepForPairing(): () => void {
        this.#pairing++;
        this.check();
        let released = false;
        return () => {
            if (released) return;
            released = true;
            this.#pairing--;
            this.check();
        };
    }

    async stop(): Promise<void> {
        this.#stopped = true;
        if (this.#timer) GLib.Source.remove(this.#timer);
        this.#timer = 0;
        const node = this.#node;
        if (!node) return;
        this.#end();
        const late = new Promise<void>((resolve) => setTimeout(resolve, STOP_GRACE_MS));
        await Promise.race([node.ended, late]);
    }

    #run(): void {
        try {
            const node = startNode();
            this.#node = node;
            void node.ended.then((status) => {
                if (this.#node === node) this.#node = null;
                if (status !== 0 && status !== EXIT_NODE_RUNNING && !this.#stopped) {
                    console.error(`[devices] the device service ended (${status}), trying again`);
                }
            });
        } catch (err) {
            console.error(`[devices] not started: ${err instanceof Error ? err.message : err}`);
        }
    }

    #end(): void {
        const node = this.#node;
        this.#node = null;
        node?.end();
    }
}

let service: DeviceService | null = null;

/** The window starts the one service of this process. */
export function startDeviceService(): DeviceService {
    service = new DeviceService();
    service.start();
    return service;
}

/** Ask for a pairing code. The node runs at least until no device can use the code any more. */
export function askForPairingCode(): PairingRequest {
    const release = service?.keepForPairing() ?? (() => undefined);
    try {
        const request = requestPairing(new DeviceFiles());
        request.done.then(release, release);
        return request;
    } catch (err) {
        release();
        throw err;
    }
}

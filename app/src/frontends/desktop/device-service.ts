/**
 * Runs the device node for the window: starts `<app> --internal-instance` while there is a paired
 * device or the person pairs one, and starts it again when it ends. With no paired device nothing
 * listens. When `steuer serve` runs the node of this data directory already, the window uses that one.
 */

import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';

import { DeviceFiles, listDevices, requestPairing, type PairingRequest } from '../../core/devices/index.ts';
import { EXIT_NODE_RUNNING } from '../instance-child.ts';
import { INSTANCE_CHILD_ARG } from './launch-mode.ts';
import { selfCommand } from './self-launch.ts';

const CHECK_SECONDS = 15;
/** How long closing the window waits for the child to say goodbye to the other devices. */
const STOP_GRACE_MS = 3_000;

export class DeviceService {
    readonly #files: DeviceFiles;
    #child: Gio.Subprocess | null = null;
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

    /** Start or stop the child, whichever the list of devices asks for. */
    check(): void {
        if (this.#stopped) return;
        let wanted = this.#pairing > 0;
        try {
            const { devices, nodeRunning } = listDevices(this.#files);
            wanted ||= devices.some((device) => !device.revoked);
            if (!this.#child && nodeRunning) return;
        } catch (err) {
            // An unreadable list: the settings page says so, and nothing is started on a guess.
            console.error(`[devices] ${err instanceof Error ? err.message : err}`);
            return;
        }
        if (wanted && !this.#child) this.#spawn();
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
        const child = this.#child;
        if (!child) return;
        const gone = new Promise<void>((resolve) => child.wait_async(null, () => resolve()));
        this.#end();
        const late = new Promise<void>((resolve) => setTimeout(resolve, STOP_GRACE_MS));
        await Promise.race([gone, late]);
    }

    #spawn(): void {
        const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDIN_PIPE });
        // The resolved workspace and the demo redirection live in process.env.
        launcher.set_environ(
            Object.entries(process.env)
                .filter((e): e is [string, string] => e[1] !== undefined)
                .map(([k, v]) => `${k}=${v}`),
        );
        try {
            const child = launcher.spawnv(selfCommand([INSTANCE_CHILD_ARG]));
            this.#child = child;
            child.wait_async(null, () => {
                if (this.#child === child) this.#child = null;
                const status = child.get_if_exited() ? child.get_exit_status() : -1;
                if (status !== 0 && status !== EXIT_NODE_RUNNING && !this.#stopped) {
                    console.error(`[devices] the device service ended (${status}), trying again`);
                }
            });
        } catch (err) {
            console.error(`[devices] not started: ${err instanceof Error ? err.message : err}`);
        }
    }

    /** Closing its stdin is what tells the child to end. */
    #end(): void {
        const child = this.#child;
        this.#child = null;
        try {
            child?.get_stdin_pipe()?.close(null);
        } catch {
            // It ended by itself already.
        }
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

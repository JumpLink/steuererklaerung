/** The device node of the window as a second process, `<app> --internal-instance` (`instance-child.ts`). */

import Gio from '@girs/gio-2.0';

import { INSTANCE_CHILD_ARG } from './launch-mode.ts';
import { selfCommand } from './self-launch.ts';

export interface RunningNode {
    /** Ask it to end. It says goodbye to the other devices first. */
    end(): void;
    /** Settles once it is gone, with its exit status. */
    ended: Promise<number>;
}

/** Throws when it cannot be started at all. */
export function startNode(): RunningNode {
    const launcher = new Gio.SubprocessLauncher({ flags: Gio.SubprocessFlags.STDIN_PIPE });
    // The resolved workspace and the demo redirection live in process.env.
    launcher.set_environ(
        Object.entries(process.env)
            .filter((e): e is [string, string] => e[1] !== undefined)
            .map(([k, v]) => `${k}=${v}`),
    );
    const child = launcher.spawnv(selfCommand([INSTANCE_CHILD_ARG]));
    return {
        // Closing its stdin is what tells the child to end.
        end: () => {
            try {
                child.get_stdin_pipe()?.close(null);
            } catch {
                // It ended by itself already.
            }
        },
        ended: new Promise((resolve) => {
            child.wait_async(null, () => resolve(child.get_if_exited() ? child.get_exit_status() : -1));
        }),
    };
}

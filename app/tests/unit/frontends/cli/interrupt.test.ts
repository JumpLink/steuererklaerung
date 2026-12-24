/**
 * Ctrl-C in a cancellable action: the first one aborts the run, the second one ends the process.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from '@gjsify/unit';
import { untilInterrupted } from '../../../../src/frontends/cli/interrupt.ts';

export default async () => {
    await describe('untilInterrupted', async () => {
        let sigintListeners: Array<() => void> = [];
        let exitCalls: Array<{ code: number }> = [];
        let originalCwd: typeof process.cwd;

        beforeEach(() => {
            sigintListeners = [];
            exitCalls = [];
            originalCwd = process.cwd;

            vi.stubGlobal('process', {
                ...process,
                // The spread copies only the OWN enumerable properties — `cwd`, `chdir` and `kill`
                // live on the PROTOTYPE. Without this line the stub is a plain object that no
                // longer knows `process.cwd()`, and every later suite that resolves a path from
                // the working directory breaks with "process.cwd is not a function".
                cwd: () => originalCwd(),
                on: (event: string, listener: () => void) => {
                    if (event === 'SIGINT') sigintListeners.push(listener);
                },
                off: (event: string, listener: () => void) => {
                    if (event === 'SIGINT') sigintListeners = sigintListeners.filter((l) => l !== listener);
                },
                exit: (code: number) => {
                    exitCalls.push({ code });
                    throw new Error(`process.exit(${code})`);
                },
            });
        });

        afterEach(() => {
            // Restore the REAL process. The stub is a plain object, so spreading it once more
            // would keep the stub alive for EVERY later suite in the run. `vi.stubGlobal`
            // remembers the previous value — that is the honest restore.
            vi.unstubAllGlobals();
        });

        await it('aborts the signal on the first Ctrl-C and stops listening afterwards', async () => {
            let signal: AbortSignal | undefined;
            let aborted = false;
            const run = untilInterrupted(async (s) => {
                signal = s;
                await new Promise<void>((resolve) => {
                    const check = () => {
                        if (s.aborted) {
                            aborted = true;
                            resolve();
                        } else {
                            setTimeout(check, 5);
                        }
                    };
                    check();
                });
            });

            // Give the promise a chance to register the listener.
            await new Promise((r) => setTimeout(r, 10));
            expect(sigintListeners.length).toBe(1);

            sigintListeners[0]!();
            await run;

            expect(signal).toBeDefined();
            expect(aborted).toBe(true);
            expect(signal?.aborted).toBe(true);
            expect(sigintListeners.length).toBe(0);
        });

        await it('ends the process on the second Ctrl-C', async () => {
            let finish: () => void = () => {};
            const run = untilInterrupted(() => new Promise<void>((resolve) => (finish = resolve)));
            sigintListeners[0]!();
            expect(exitCalls.length).toBe(0);
            expect(() => sigintListeners[0]!()).toThrow('process.exit(130)');
            finish();
            await run;
        });
    });
};

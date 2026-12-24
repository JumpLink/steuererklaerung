/**
 * Ctrl-C as an {@link AbortSignal}, for the actions that stop at one (`cancellable`).
 */

/** What a shell reports for a process that Ctrl-C ended. */
const EXIT_INTERRUPTED = 130;

/**
 * Run `run` with a signal that the first Ctrl-C aborts. The run then ends on its own terms, with what
 * it did so far written and journaled; a second Ctrl-C ends the process.
 */
export function untilInterrupted<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const onSigint = (): void => {
        if (controller.signal.aborted) process.exit(EXIT_INTERRUPTED);
        controller.abort();
    };
    process.on('SIGINT', onSigint);
    return run(controller.signal).finally(() => process.off('SIGINT', onSigint));
}

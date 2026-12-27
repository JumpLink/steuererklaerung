/**
 * Many ask, few reads: one runs at a time, and who asks while it runs shares the one after it. That one began
 * after they asked, so it has seen what they wrote.
 */
export function afterTheLast<T>(read: () => Promise<T>): () => Promise<T> {
    let running: Promise<unknown> = Promise.resolve();
    let next: Promise<T> | null = null;
    return () => {
        next ??= running.then(() => {
            next = null;
            const now = read();
            running = now.catch(() => undefined);
            return now;
        });
        return next;
    };
}

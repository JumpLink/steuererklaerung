/**
 * One backup before the first change of an assistant session (ADR 0005).
 *
 * The first write of a session takes a snapshot and waits for it; every later write of the same
 * session rides on it, so a conversation with forty writes costs one backup folder. A failed
 * snapshot is remembered: the session's writes stay declined, with no "proceed once without" — the
 * way out is switching the assistant off, because a write the person cannot get back is exactly
 * what the snapshot is for.
 */

export class SessionBackupError extends Error {
    constructor(cause: unknown) {
        const why = cause instanceof Error ? cause.message : String(cause);
        super(
            `No change was made: the backup that must precede an assistant's first change failed (${why}). ` +
                'Writes stay blocked for this session; switch the assistant off or fix the backup and start a new session.',
        );
        this.name = 'SessionBackupError';
    }
}

export class SessionBackupGate {
    /** `true` = snapshot taken; an error = the one that blocks the session. */
    private readonly sessions = new Map<string, true | SessionBackupError>();
    private readonly running = new Map<string, Promise<void>>();

    /** The write waits for it; an encrypted backup is asynchronous. */
    constructor(private readonly backup: () => void | Promise<void>) {}

    /** Resolves when the session may write; rejects with {@link SessionBackupError} when it may not. */
    async ensure(session: string): Promise<void> {
        const known = this.sessions.get(session);
        if (known === true) return;
        if (known) throw known;
        let run = this.running.get(session);
        if (!run) {
            run = (async () => {
                try {
                    await this.backup();
                    this.sessions.set(session, true);
                } catch (err) {
                    this.sessions.set(session, new SessionBackupError(err));
                } finally {
                    this.running.delete(session);
                }
            })();
            this.running.set(session, run);
        }
        await run;
        const result = this.sessions.get(session);
        if (result && result !== true) throw result;
    }
}

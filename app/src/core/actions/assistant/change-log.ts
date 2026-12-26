/**
 * The assistant's change log (ADR 0005): one NDJSON line per write tool that returned, appended by
 * the MCP server's child process into `assistant-changes.ndjson` in the app's data directory.
 *
 * It records REFERENCES, never values — time, session, tool, outcome and the NAMES of the fields
 * the call carried. No amounts, no Steuernummern, no document bodies, so the log never becomes a
 * second copy of the tax data. It is still the shape of someone's bookkeeping: 0600 in a 0700
 * directory, and `createBackup` takes it along.
 */

import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { userDataDir } from '../../paths.ts';

export const CHANGE_LOG_FILE = 'assistant-changes.ndjson';

/**
 * The ACP session the MCP child serves. Only a server started for the assistant carries it; the
 * guard in `frontends/mcp/write-guard.ts` stays off without it, so an externally registered client
 * sees no change.
 */
export const ACP_SESSION_ENV = 'STEUER_ACP_SESSION';

/**
 * Marks an MCP server the app started for its own assistant pane (`lotsmanMcpLaunch`). The ACP
 * session id is assigned by the agent after `session/new`, so it cannot be in the child's env; this
 * marker is what tells the child it serves the assistant at all.
 */
export const ASSISTANT_ENV = 'STEUER_ASSISTANT';

/**
 * The autonomy level the app hands the assistant's MCP child (`assistant.autonomy`, ADR 0008):
 * `autonomous` | `confirm-writes` | `read-only` | `full`. Only read under {@link ASSISTANT_ENV}.
 */
export const ASSISTANT_AUTONOMY_ENV = 'STEUER_ASSISTANT_AUTONOMY';

/**
 * Set by the app's own pane, whose chat asks the person before every change under `confirm-writes`
 * (lotsman stands between the agent and this server, ADR 0008's addendum of 2026-12-26). Without it the
 * server queues each of those changes itself. Only read under {@link ASSISTANT_ENV}.
 */
export const ASSISTANT_ASKS_ENV = 'STEUER_ASSISTANT_ASKS_IN_CHAT';

type Env = Record<string, string | undefined>;

export function isAssistantServer(env: Env = process.env): boolean {
    return env[ASSISTANT_ENV]?.trim() === '1';
}

let processSession: string | null = null;

/**
 * The session id the write guard keys its once-per-session backup and the change log on, or `null`
 * when this server is not the assistant's. An explicit `STEUER_ACP_SESSION` wins; otherwise the
 * assistant marker yields ONE generated id per process. The agent starts one MCP child per agent
 * process, so that is the session in practice; if it ever shares a child across chats the backup is
 * taken once per child, which is still before the first write.
 */
export function assistantSessionId(env: Env = process.env): string | null {
    const explicit = env[ACP_SESSION_ENV]?.trim();
    if (explicit) return explicit;
    if (!isAssistantServer(env)) return null;
    processSession ??= randomUUID();
    return processSession;
}

/**
 * Why `submit_filing` refuses under the assistant, or `null` when it may run. ADR 0005: the
 * keystore PIN is never handed to an agent, and this tool takes it as an argument. Checked before
 * the PIN is read; the person submits from the app's ELSTER page instead.
 */
export function submitFilingRefusal(env: Env = process.env): string | null {
    return isAssistantServer(env)
        ? 'Submitting to ELSTER is not available through the assistant: the keystore PIN is never passed through an assistant. Submit from the ELSTER page of the app.'
        : null;
}

export type ChangeOutcome = 'ok' | 'error' | 'declined';

export interface ChangeLogEntry {
    /** ISO time the tool returned. */
    time: string;
    /** The ACP session that made the call. */
    session: string;
    tool: string;
    /** `declined` = refused before the tool ran (no backup, so no write). */
    outcome: ChangeOutcome;
    /** Names of the arguments the call carried — never their values. */
    fields: string[];
}

export function changeLogPath(): string {
    return join(userDataDir(), CHANGE_LOG_FILE);
}

export function appendChangeLog(entry: ChangeLogEntry, path: string = changeLogPath()): void {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    appendFileSync(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    // `mode` only applies when the file is created; a log that already existed keeps its old bits.
    chmodSync(path, 0o600);
}

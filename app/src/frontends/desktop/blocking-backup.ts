/**
 * The encrypted backup before a migration, as a synchronous call.
 *
 * The migration hook cannot await: age's stream is asynchronous, and a nested GLib loop spun from
 * inside a promise continuation never finishes (measured under GJS). So the hook starts the same
 * child the window uses for "Back up now" (`<app> --internal-backup <reason>`) and waits for it.
 */

import { spawnSync } from 'node:child_process';

import { BackupError, type BlockingEncryptedBackup } from '../../core/actions/backup.ts';
import { BACKUP_RESULT_PREFIX } from './background-backup.ts';
import { BACKUP_CHILD_ARG } from './launch-mode.ts';
import { selfCommand } from './self-launch.ts';

export const blockingEncryptedBackup: BlockingEncryptedBackup = (reason) => {
    const [command, ...args] = selfCommand([BACKUP_CHILD_ARG, reason]);
    const run = spawnSync(command, args, { encoding: 'utf8', env: process.env });
    const line = String(run.stdout ?? '')
        .split('\n')
        .reverse()
        .find((l) => l.startsWith(BACKUP_RESULT_PREFIX));
    if (!line) {
        const last = String(run.stderr ?? '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .at(-1);
        throw new Error(last ?? `Die Sicherung vor der Migration ist fehlgeschlagen (Exit ${run.status}).`);
    }
    const parsed = JSON.parse(line.slice(BACKUP_RESULT_PREFIX.length)) as
        | { ok: true; path: string }
        | { ok: false; error: string; detail?: { code: string; params?: Record<string, string | number> } };
    if (parsed.ok) return parsed.path;
    throw parsed.detail ? new BackupError(parsed.error, parsed.detail) : new Error(parsed.error);
};

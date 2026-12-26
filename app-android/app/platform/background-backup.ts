/**
 * The desktop's `frontends/desktop/background-backup.ts` on a phone. The desktop copies in a second
 * process; Android starts none for an app, so the window waits for the copy.
 */
import { runConfiguredBackup } from "../../../app/src/core/actions/backup-encrypted.ts";

let running: Promise<{ path: string }> | null = null;

export const isBackupRunning = (): boolean => running !== null;

export function runBackupInBackground(reason = "manual"): Promise<{ path: string }> {
  running ??= runConfiguredBackup({ reason }).finally(() => {
    running = null;
  });
  return running;
}

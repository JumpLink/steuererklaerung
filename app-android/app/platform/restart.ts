/**
 * The desktop's `frontends/desktop/restart.ts` on a phone. The mode is decided once, when the app starts,
 * so changing it starts the app anew. There is no command line to repeat: the choice in the settings is
 * all the new start has.
 */
import { Application } from "@nativescript/core";

import { runAction } from "../../../app/src/core/commands/catalog/run.ts";

export const canRestart = (): boolean => true;

export async function rememberMode(mode: "demo" | "own"): Promise<void> {
  await runAction("patch_user_settings", { patch: { preferredMode: mode } }, { origin: "desktop" });
}

export async function restartInMode(_app: unknown, mode: "demo" | "own"): Promise<void> {
  await rememberMode(mode);
  const context = Application.android.context;
  const start = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
  context.startActivity(android.content.Intent.makeRestartActivityTask(start.getComponent()));
  // Android would keep the process, and with it the data the app has open.
  java.lang.Runtime.getRuntime().exit(0);
}

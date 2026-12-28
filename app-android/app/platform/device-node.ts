/**
 * The desktop's `frontends/desktop/device-node.ts` on a phone. Android starts no second process for an app,
 * so the node runs in this one, as long as the app is open.
 */
import { Application } from "@nativescript/core";

import type { RunningNode } from "../../../app/src/frontends/desktop/device-node.ts";
import { APP_VERSION } from "../../../app/src/frontends/desktop/constants.ts";
import { runInstance } from "../../../app/src/frontends/instance-child.ts";

/** Without this lock most phones drop the announcements of the other devices in the network. */
function hearAnnouncements(): () => void {
  const context = Application.android.context;
  const wifi = context.getSystemService(android.content.Context.WIFI_SERVICE) as android.net.wifi.WifiManager | null;
  const lock = wifi?.createMulticastLock("steuererklaerung-devices");
  lock?.acquire();
  return () => {
    if (lock?.isHeld()) lock.release();
  };
}

export function startNode(): RunningNode {
  let end = (): void => undefined;
  const over = new Promise<void>((resolve) => (end = resolve));
  const stopHearing = hearAnnouncements();
  return { end, ended: runInstance(APP_VERSION, over).finally(stopHearing) };
}

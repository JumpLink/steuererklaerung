import blueprintPlugin from "@gjsify/vite-plugin-blueprint";
import { defineNativescriptConfig } from "@gjsify/nativescript-vite";
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin, type UserConfig } from "vite";

import { writeIconResource } from "./icons.ts";
import { licenses } from "./licenses.ts";
import { inOneFile, nodeOnGio, ownFiles, plainWorkers, sharedCore } from "./shared-core.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Files of the desktop's window that a phone has its own version of. */
const OWN: [RegExp, string][] = [
  [/frontends\/desktop\/lotsman-panel\.ts$/, "app/platform/without/lotsman-panel.ts"],
  [/frontends\/desktop\/read\/channel\.ts$/, "app/platform/read-channel.ts"],
  [/frontends\/desktop\/scan\/channel\.ts$/, "app/scan/channel.ts"],
  [/frontends\/desktop\/scan\/camera\.ts$/, "app/scan/camera.ts"],
  [/frontends\/desktop\/widgets\/drawing\.ts$/, "app/platform/drawing.ts"],
  [/frontends\/desktop\/icons\.ts$/, "app/platform/icons.ts"],
  [/frontends\/desktop\/i18n-init\.ts$/, "app/i18n.ts"],
  [/frontends\/desktop\/restart\.ts$/, "app/platform/restart.ts"],
  [/frontends\/desktop\/device-node\.ts$/, "app/platform/device-node.ts"],
  [/frontends\/desktop\/background-backup\.ts$/, "app/platform/background-backup.ts"],
];
/** The package's entry also builds a shell from GTK's XML, which the port does not take. */
const fileDialogOnly: Plugin = {
  name: "steuer:file-dialog-only",
  enforce: "pre",
  resolveId: (id) =>
    id === "@gjsify/adwaita-app" ? here("node_modules/@gjsify/adwaita-app/lib/esm/file-dialog.js") : undefined,
};

writeIconResource();

const config = defineNativescriptConfig(
  {
    giRenderer: true,
    giReal: ["Gio", "GLib", "GioUnix"],
    aliases: nodeOnGio(),
    // The desktop catalogue (`app/po`) is shared: the build compiles it to `.mo` assets that
    // `app/i18n.ts` binds on the device. Needs `msgfmt` on PATH.
    locale: { poDirectory: here("../app/po"), domain: "eu.jumplink.Steuererklaerung" },
  },
  mergeConfig(sharedCore, {
    plugins: [licenses({ write: true }), fileDialogOnly, ownFiles(OWN), blueprintPlugin({ template: { renderer: "adwaita-nativescript" } })],
    ...(process.env.OUT ? { build: { outDir: process.env.OUT, emptyOutDir: true } } : {}),
  }) as never,
);

export default async (env: never): Promise<UserConfig> =>
  plainWorkers(inOneFile(await (config as unknown as (env: never) => Promise<UserConfig>)(env)));

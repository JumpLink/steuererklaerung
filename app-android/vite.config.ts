import blueprintPlugin from "@gjsify/vite-plugin-blueprint";
import { defineNativescriptConfig } from "@gjsify/nativescript-vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeConfig, type Plugin, type UserConfig } from "vite";

import { writeIconResource } from "./icons.ts";
import { inOneFile, nodeOnGio, sharedCore } from "./shared-core.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** Files of the desktop's window that a phone has its own version of. */
const OWN: [RegExp, string][] = [
  [/frontends\/desktop\/lotsman-panel\.ts$/, "app/platform/without/lotsman-panel.ts"],
  [/frontends\/desktop\/read\/channel\.ts$/, "app/platform/read-channel.ts"],
  [/frontends\/desktop\/scan\/channel\.ts$/, "app/platform/without/scan.ts"],
  [/frontends\/desktop\/scan\/camera\.ts$/, "app/platform/without/scan.ts"],
  [/frontends\/desktop\/widgets\/chart\.ts$/, "app/platform/chart.ts"],
  [/frontends\/desktop\/icons\.ts$/, "app/platform/icons.ts"],
  [/frontends\/desktop\/i18n-init\.ts$/, "app/i18n.ts"],
  [/frontends\/desktop\/restart\.ts$/, "app/platform/restart.ts"],
  [/frontends\/desktop\/device-node\.ts$/, "app/platform/device-node.ts"],
  [/frontends\/desktop\/background-backup\.ts$/, "app/platform/background-backup.ts"],
];
const ownFiles: Plugin = {
  name: "steuer:own-files",
  enforce: "pre",
  resolveId(id, importer) {
    // The package's entry also builds a shell from GTK's XML, which the port does not take.
    if (id === "@gjsify/adwaita-app") return here("node_modules/@gjsify/adwaita-app/lib/esm/file-dialog.js");
    if (!id.startsWith(".") || !importer) return undefined;
    const file = resolve(dirname(importer.split("?")[0]), id);
    const own = OWN.find(([path]) => path.test(file));
    return own && here(own[1]);
  },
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
    plugins: [ownFiles, blueprintPlugin({ template: { renderer: "adwaita-nativescript" } })],
    ...(process.env.OUT ? { build: { outDir: process.env.OUT, emptyOutDir: true } } : {}),
  }) as never,
);

export default async (env: never): Promise<UserConfig> =>
  inOneFile(await (config as unknown as (env: never) => Promise<UserConfig>)(env));

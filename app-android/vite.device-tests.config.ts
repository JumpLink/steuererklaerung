import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineNativescriptConfig } from "@gjsify/nativescript-vite";
import blueprintPlugin from "@gjsify/vite-plugin-blueprint";
import { mergeConfig, type Plugin, type UserConfig } from "vite";

import { LEFT_OUT } from "./device-tests/left-out.ts";
import { inOneFile, nodeOnGio, ownFiles, plainWorkers, sharedCore } from "./shared-core.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const TESTS = "../app/tests";

/** The suites of the desktop that run here, optionally only those whose path contains `ONLY`. */
function suites(only = process.env.ONLY ?? ""): string {
  const list = readFileSync(here(`${TESTS}/test.mts`), "utf8");
  const known = [...list.matchAll(/^import (\w+) from '\.\/(unit\/[^']+)';/gm)];
  const chosen = known.filter(([, , path]) => {
    const imports = [...readFileSync(here(`${TESTS}/${path}`), "utf8").matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    const reason = LEFT_OUT.find((rule) => rule.path?.test(path) || imports.some((name) => rule.imports?.test(name)));
    return !reason && path.includes(only);
  });
  if (chosen.length === 0) throw new Error(`No test matches "${only}"`);
  const lines = chosen.map(([, name, path]) => `import ${name} from ${JSON.stringify(here(`${TESTS}/${path}`))};`);
  return `${lines.join("\n")}\nexport default { ${chosen.map(([, name]) => name).join(", ")} };`;
}

/** The app's own start file, replaced by the tests. NativeScript takes its name from `package.json`. */
const testsInsteadOfApp: Plugin = {
  name: "steuer:device-tests",
  enforce: "pre",
  resolveId: (id) => (id === "virtual:core-tests" ? "\0core-tests" : undefined),
  load(id) {
    if (id === "\0core-tests") return suites();
    if (id.split("?")[0] === here("app/app.ts")) return `import ${JSON.stringify(here("device-tests/entry.ts"))};`;
  },
};

/** The test of the scan steps asks for the files it computes with. The desktop's workers would be built here too. */
const phoneFiles = ownFiles([
  [/desktop\/scan\/model-files\.ts$/, "app/scan/model-files.ts"],
  [/desktop\/scan\/channel\.ts$/, "app/scan/channel.ts"],
  [/desktop\/read\/channel\.ts$/, "app/platform/read-channel.ts"],
]);

const config = defineNativescriptConfig(
  { giRenderer: true, giReal: ["Gio", "GLib", "GioUnix"], aliases: nodeOnGio() },
  mergeConfig(sharedCore, {
    plugins: [testsInsteadOfApp, phoneFiles, blueprintPlugin({ template: { renderer: "adwaita-nativescript" } })],
    ...(process.env.OUT ? { build: { outDir: process.env.OUT, emptyOutDir: true } } : {}),
  }) as never,
);

export default async (env: never): Promise<UserConfig> =>
  plainWorkers(inOneFile(await (config as unknown as (env: never) => Promise<UserConfig>)(env)));

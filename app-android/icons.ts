/**
 * The symbolic icons the desktop's window names, as one GResource. GTK finds them in the icon theme of
 * the system, a phone has none, so they come from `@gjsify/adwaita-icons`. A name that is in neither
 * place stops the build: on the desktop it would show the "image missing" picture.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const NAME = /\b[a-z][a-z0-9-]*-symbolic\b/g;
/** Next to the sources, because `app/platform/icons.ts` imports it. Not in git. */
const TARGET = here("app/icons");
const PREFIX = "/eu/jumplink/Steuererklaerung/icons";
const APP_ICON = "eu.jumplink.Steuererklaerung";

function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.(ts|blp)$/.test(file) && !file.endsWith(".test.ts"))
    .map((file) => join(folder, file));
}

export function iconNames(folders: string[]): string[] {
  const names = new Set<string>();
  for (const file of folders.flatMap(filesIn)) for (const [name] of readFileSync(file, "utf8").matchAll(NAME)) names.add(name);
  return [...names].sort();
}

/** The SVGs of the package. The comment above each export holds the name of the icon. */
function adwaitaIcons(): Map<string, string> {
  const folder = here("node_modules/@gjsify/adwaita-icons");
  const icons = new Map<string, string>();
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".ts"))) {
    const source = readFileSync(join(folder, file), "utf8");
    for (const [, name, svg] of source.matchAll(/\/\*\* ([a-z0-9-]+) \*\/\nexport const \w+ = `([^`]*)`/g)) icons.set(name, svg);
  }
  return icons;
}

export function writeIconResource(): void {
  const icons = adwaitaIcons();
  const names = iconNames([here("../app/src/frontends/desktop"), here("../app/src/core")]);
  const missing = names.filter((name) => !icons.has(name));
  if (missing.length > 0) throw new Error(`No Adwaita icon of this name: ${missing.join(", ")}`);

  rmSync(TARGET, { recursive: true, force: true });
  mkdirSync(TARGET, { recursive: true });
  for (const name of names) writeFileSync(join(TARGET, `${name}.svg`), icons.get(name)!);
  copyFileSync(here("data/Android/src/main/res/mipmap-xxxhdpi/ic_launcher.png"), join(TARGET, `${APP_ICON}.png`));
  const files = [
    ...names.map((name) => `<file alias="scalable/actions/${name}.svg">${name}.svg</file>`),
    `<file alias="192x192/apps/${APP_ICON}.png">${APP_ICON}.png</file>`,
  ];
  writeFileSync(
    join(TARGET, "icons.gresource.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<gresources>\n<gresource prefix="${PREFIX}">\n${files.join("\n")}\n</gresource>\n</gresources>\n`,
  );
}

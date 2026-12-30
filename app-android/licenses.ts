/**
 * The licence texts of everything inside the app, as one file in the package (`assets/licenses.txt`). MIT, BSD,
 * Apache and LGPL all ask that their text travels with the program. The list comes from the bundle itself, so a new
 * dependency brings its text along, and one without a text stops the build.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/** What comes as a library for Android or as data, and no import shows. */
const BESIDE_THE_BUNDLE: [string, string][] = [
  ["Steuererklärung", "../LICENSE"],
  ["NativeScript runtime for Android; AndroidX and Kotlin, under the same licence", "licenses/nativescript-android.txt"],
  ["V8, inside the runtime of NativeScript", "licenses/v8.txt"],
  ["GLib and the libraries around it", "node_modules/@gjsify/gi-runtime-android/platforms/THIRD-PARTY-NOTICES.md"],
  ["OpenSSL and glib-networking", "node_modules/@gjsify/gi-runtime-android-tls/platforms/THIRD-PARTY-NOTICES.md"],
  ["Tesseract and its German data", "../node_modules/tesseract.js-core/LICENSE"],
  ["The model that finds the paper in a photo (scanic-ml)", "../node_modules/scanic/LICENSE"],
  ["The words of generated passphrases", "licenses/eff-wordlist.txt"],
];

/** Packages that name a licence but bring no text, each with where the text is. */
const TEXT_ELSEWHERE: [RegExp, string][] = [
  [/^@gjsify\/adwaita-icons$/, "licenses/adwaita-icons.txt"],
  [/^@(gjsify|girs)\//, "licenses/gjsify.txt"],
  [/^@nodable\/entities$/, "licenses/nodable-entities.txt"],
  [/^domrobot-client$/, "licenses/domrobot-client.txt"],
];

const packages = new Map<string, string>();

function note(module: string): void {
  const found = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(module.replace(/^\0+/, "").split("?")[0]);
  if (found && existsSync(join(found[1], "package.json"))) packages.set(found[1], found[2]);
}

/** The package's own text, then those of what it carries inside itself (unpdf: pdf.js and its decoders). */
function textOf(folder: string): string | undefined {
  const file = readdirSync(folder).find((name) => /^(licen[cs]e|copying)(\.|-|$)/i.test(name));
  if (!file) return undefined;
  const inside = join(folder, "dist/licenses");
  const parts = existsSync(inside) ? readdirSync(inside).sort().map((name) => join(inside, name)) : [];
  return [join(folder, file), ...parts].map((path) => readFileSync(path, "utf8").trim()).join("\n\n");
}

function everything(): string {
  const parts = BESIDE_THE_BUNDLE.map(([name, file]) => [name, readFileSync(here(file), "utf8").trim()]);
  const missing: string[] = [];
  const byText = new Map<string, string[]>();
  for (const [folder, name] of [...packages].sort(([, a], [, b]) => a.localeCompare(b))) {
    const { version, license, repository } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    const elsewhere = TEXT_ELSEWHERE.find(([packages]) => packages.test(name))?.[1];
    const text = textOf(folder) ?? (elsewhere && readFileSync(here(elsewhere), "utf8").trim());
    if (!text) missing.push(`${name}@${version} (${license ?? "no licence"}, ${repository?.url ?? repository ?? folder})`);
    else byText.set(text, [...(byText.get(text) ?? []), `${name} ${version}`]);
  }
  if (missing.length > 0) throw new Error(`No licence text for:\n  ${missing.join("\n  ")}`);
  const line = "=".repeat(78);
  return [...parts, ...[...byText].map(([text, names]) => [names.join(", "), text])]
    .map(([name, text]) => `${line}\n${name}\n${line}\n\n${text}\n`)
    .join("\n");
}

/** Also for the build of a worker, which is one of its own and ends before that of the app. */
export function licenses({ write = false } = {}): Plugin {
  return {
    name: "steuer:licenses",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const [module, { renderedLength }] of Object.entries(chunk.modules)) if (renderedLength > 0) note(module);
      }
      if (write) this.emitFile({ type: "asset", fileName: "assets/licenses.txt", source: everything() });
    },
  };
}

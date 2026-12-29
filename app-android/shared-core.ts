/**
 * What a Vite build needs to take in the shared code of the desktop app (`app/src`, `packages/*`):
 * where its imports lead on a phone. The runtime side is `app/platform`.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, UserConfig } from "vite";

import { licenses } from "./licenses.ts";
import { unicodeClasses } from "./unicode-classes.ts";

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const manifest = (path: string) => JSON.parse(readFileSync(here(path), "utf8"));
const without = (name: string): string => here(`app/platform/without/${name}.ts`);

type Exports = string | { import?: Exports; default?: Exports };

function fileOf(entry: Exports | undefined): string {
  if (typeof entry === "string") return entry;
  const inner = entry?.import ?? entry?.default;
  if (!inner) throw new Error("An export without a file");
  return fileOf(inner);
}

/** An alias also catches the paths below it, and the first match counts: the longer ones go first. */
const longestFirst = (aliases: string[][]): string[][] => aliases.sort(([a], [b]) => b.length - a.length);

/**
 * gjsify maps these Node modules to a small bridge or to nothing on NativeScript. The app has the real
 * GLib and Gio on the phone, so they lead to gjsify's normal modules, as on the desktop.
 */
const NODE_ON_GIO = ["child_process", "crypto", "dgram", "dns", "fs", "net", "os", "tls", "url", "zlib"];

export function nodeOnGio(): Record<string, string> {
  const aliases: Record<string, string> = {};
  for (const name of NODE_ON_GIO) {
    const exports: Record<string, Exports> = manifest(`node_modules/@gjsify/${name}/package.json`).exports;
    for (const path of Object.keys(exports)) {
      if (path.includes("*") || path === "./package.json") continue;
      const file = here(`node_modules/@gjsify/${name}/${fileOf(exports[path])}`);
      for (const known of [`node:${name}`, name, `@gjsify/${name}`]) aliases[known + path.slice(1)] = file;
    }
  }
  return {
    ...Object.fromEntries(longestFirst(Object.entries(aliases))),
    "node:readline": without("terminal"),
    readline: without("terminal"),
    system: without("terminal"),
  };
}

const GI_MODULES = {
  "@girs/adw-1": "gi://Adw?version=1",
  "@girs/gdk-4.0": "gi://Gdk?version=4.0",
  "@girs/gio-2.0": "gi://Gio?version=2.0",
  "@girs/glib-2.0": "gi://GLib?version=2.0",
  "@girs/gobject-2.0": "gi://GObject?version=2.0",
  "@girs/graphene-1.0": "gi://Graphene?version=1.0",
  "@girs/gtk-4.0": "gi://Gtk?version=4.0",
};

const WORKSPACE = ["charts", "dms", "invoice-pdf", "kredit", "paperless", "scan", "shared", "store"];

/** Every entry of our own packages by its name. */
function workspacePackages(): Record<string, string> {
  const entries = WORKSPACE.flatMap((name) => {
    const { exports, main } = manifest(`../packages/${name}/package.json`);
    const paths: Record<string, Exports> = exports ?? { ".": main };
    return Object.entries(paths).map(([path, entry]) => [
      `@steuererklaerung/${name}${path.slice(1)}`,
      here(`../packages/${name}/${fileOf(entry)}`),
    ]);
  });
  return Object.fromEntries(longestFirst(entries));
}

export const sharedCore: UserConfig = {
  // Vite writes `{}` for both in an app build, and every module would have an environment of its own.
  define: { "process.env": "globalThis.process.env", "globalThis.process.env": "globalThis.process.env" },
  plugins: [
    unicodeClasses(),
    ownFiles([[/packages\/invoice-pdf\/src\/sheet-cairo\.ts$/, "app/platform/pdf-sheet.ts"]]),
    {
      name: "steuer:drawing",
      enforce: "pre",
      resolveId: (id: string) =>
        id === "cairo" || /^(gi:\/\/|@girs\/)(Pango|Gst|GdkPixbuf|Gsk|cairo)/i.test(id) ? without("drawing") : undefined,
    },
  ],
  resolve: {
    alias: {
      ...GI_MODULES,
      ...workspacePackages(),
      "@steuererklaerung/eric": without("eric"),
      "@anthropic-ai/claude-agent-sdk": without("agents"),
      "@lotsman/core": without("agents"),
      "fast-xml-parser": here("../node_modules/fast-xml-parser/src/fxp.js"),
      scanic: here("../node_modules/scanic/dist/scanic.js"),
    },
  },
  // What `without/` leaves out is `undefined` where a module only names it.
  build: { rolldownOptions: { shimMissingExports: true } },
};

/** Files of the desktop, by their path, that the phone has a version of its own of. */
export function ownFiles(list: [RegExp, string][]): Plugin {
  return {
    name: "steuer:own-files",
    enforce: "pre",
    resolveId(id, importer) {
      if (!id.startsWith(".") || !importer) return undefined;
      const file = resolve(dirname(importer.split("?")[0]), id);
      const own = list.find(([path]) => path.test(file));
      return own && here(own[1]);
    },
  };
}

/**
 * A worker of NativeScript has no GObject engine, and a module that asks for GLib keeps it from starting.
 * Tesseract names Node's files for a path it does not take here: in a worker they are empty.
 */
const noNodeInWorkers: Plugin = {
  name: "steuer:no-node-in-workers",
  enforce: "pre",
  resolveId: (id) => (/\/node_modules\/@gjsify\/|^node:|^(fs|path|crypto|url|module|worker_threads)$/.test(id) ? "\0not-in-a-worker" : undefined),
  load: (id) => (id === "\0not-in-a-worker" ? "export default {};" : undefined),
  generateBundle(_options, bundle) {
    for (const chunk of Object.values(bundle)) {
      const missing = chunk.type === "chunk" ? chunk.imports : [];
      if (missing.length > 0) this.error(`The worker asks for ${missing.join(", ")}, which it does not have.`);
    }
  },
};

export function plainWorkers(config: UserConfig): UserConfig {
  const plugins = config.worker?.plugins;
  config.worker = { ...config.worker, plugins: () => [licenses(), noNodeInWorkers, ...(plugins?.() ?? [])] };
  return config;
}

/** One file: split into chunks, modules of the core run before `app/platform` has set anything up. */
export function inOneFile(config: UserConfig): UserConfig {
  for (const options of [config.build?.rolldownOptions, config.build?.rollupOptions]) {
    if (!options) continue;
    const output = Array.isArray(options.output) ? options.output[0] : options.output;
    const { manualChunks: _none, ...rest } = (output ?? {}) as Record<string, unknown>;
    options.output = { ...rest, codeSplitting: false };
  }
  return config;
}

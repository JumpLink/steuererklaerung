import blueprintPlugin from "@gjsify/vite-plugin-blueprint";
import { defineNativescriptConfig } from "@gjsify/nativescript-vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { unicodeClasses } from "./unicode-classes.ts";
const up = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const main = (n: string) => { const j = JSON.parse(readFileSync(up(`../packages/${n}/package.json`), "utf8")); const e = j.exports?.["."] ?? j.main; return typeof e === "string" ? e : (e.import ?? e.default); };
const pk = Object.fromEntries(["charts","dms","eric","invoice-pdf","kredit","paperless","scan","shared","store"].map((n) => ["@steuererklaerung/" + n, up(`../packages/${n}/${main(n)}`)]));
const gj = (n: string, sub = ".") => { const j = JSON.parse(readFileSync(up(`node_modules/@gjsify/${n}/package.json`), "utf8")); let e = j.exports?.[sub] ?? j.module; while (e && typeof e !== "string") e = e.import ?? e.default; return up(`node_modules/@gjsify/${n}/${e}`); };
const node: Record<string, string> = {};
for (const n of ["fs", "net", "tls", "dgram", "os", "zlib", "child_process", "dns", "crypto", "url"]) {
  const j = JSON.parse(readFileSync(up(`node_modules/@gjsify/${n}/package.json`), "utf8"));
  for (const sub of Object.keys(j.exports)) if (sub !== "." && !sub.includes("*") && sub !== "./package.json") for (const k of [`node:${n}`, n, `@gjsify/${n}`]) node[k + sub.slice(1)] = gj(n, sub);
}
for (const n of ["fs", "net", "tls", "dgram", "os", "zlib", "child_process", "dns", "crypto", "url"]) for (const k of [`node:${n}`, n, `@gjsify/${n}`]) node[k] = n === "fs" ? up("node_modules/@gjsify/fs/lib/esm") : gj(n);
node["node:fs/promises"] = node["fs/promises"] = gj("fs", "./promises");
node["node:readline"] = node.readline = up("app/probe/readline.ts");
node.system = up("app/probe/system.ts");
const lazyGtype = { name: "lazy-gtype", transform(code: string) { const i = code.indexOf("throw TypeError(`GObject.type_ensure"); if (i < 0) return undefined; const j = code.indexOf(")", i); return { code: code.slice(0, i) + "return" + code.slice(j + 1), map: null }; } };
const girs = { "@girs/adw-1": "gi://Adw?version=1", "@girs/gtk-4.0": "gi://Gtk?version=4.0", "@girs/gio-2.0": "gi://Gio?version=2.0", "@girs/glib-2.0": "gi://GLib?version=2.0", "@girs/gobject-2.0": "gi://GObject?version=2.0", "@girs/gdk-4.0": "gi://Gdk?version=4.0", "@girs/graphene-1.0": "gi://Graphene?version=1.0" };
const base = defineNativescriptConfig(
  { giRenderer: true, giReal: ["Gio", "GLib", "GioUnix"], aliases: node, locale: { poDirectory: up("../app/po"), domain: "eu.jumplink.Steuererklaerung" } },
  { define: { "process.env": "globalThis.process.env" }, plugins: [lazyGtype, unicodeClasses(), { name: "node-on-gio", enforce: "pre", resolveId(id: string) { if (/scan\/camera\.ts$/.test(id)) return up("app/probe/stub.ts"); const m = /^gi:\/\/(Pango|Gst|GdkPixbuf|cairo)/.exec(id) ?? /^@girs\/(pango|gst|gdkpixbuf|gsk)-/.exec(id); if (m || id === "cairo") return up("app/probe/stub.ts"); } } as never, blueprintPlugin({ template: { renderer: "adwaita-nativescript" } })],
    resolve: { alias: { "@lotsman/core": up("app/probe/stub.ts"), "@anthropic-ai/claude-agent-sdk": up("app/probe/stub.ts"), "probe-entry": up(`app/probe/${process.env.PROBE ?? "core"}.ts`), ...girs, ...pk, "@steuererklaerung/eric": up("app/probe/stub.ts"), "fast-xml-parser": up("../node_modules/fast-xml-parser/src/fxp.js"), scanic: up("node_modules/scanic/dist/scanic.js") } },
    build: process.env.PROBE_OUT ? { outDir: process.env.PROBE_OUT, emptyOutDir: true, rolldownOptions: { shimMissingExports: true } } : { rolldownOptions: { shimMissingExports: true } } }
);

export default async (env: never) => {
  const c = await (base as unknown as (e: never) => Promise<any>)(env);
  for (const o of [c.build?.rolldownOptions, c.build?.rollupOptions]) if (o) { o.output = { ...(Array.isArray(o.output) ? o.output[0] : o.output), codeSplitting: false }; delete o.output.manualChunks; }
  return c;
};

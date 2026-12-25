import "./setup";
import "../engine";
import "./setup2";
import "../i18n";
import { Application } from "@nativescript/core";
const log = (s: string) => { for (let i = 0; i < s.length; i += 900) console.log("SPROBE " + s.slice(i, i + 900)); };
async function step(name: string, fn: () => unknown) { const t = Date.now(); try { const r = await fn(); log(`PASS ${name} ${Date.now() - t}ms ${typeof r === "string" ? r : JSON.stringify(r) ?? ""}`); return r; } catch (e: any) { log(`FAIL ${name} ${Date.now() - t}ms ${e?.message ?? e}\n${String(e?.stack ?? "").split("\n").slice(0, 12).join("\n")}`); } }
async function main() {
  await step("intl", () => JSON.stringify({ intl: typeof Intl, n: (1234.5).toLocaleString("de-DE", { minimumFractionDigits: 2 }), d: new Date(0).toLocaleDateString("de-DE"), dl: new Date(0).toLocaleDateString("de-DE", { month: "long" }), cmp: ["z", "ä", "a"].sort((a, b) => a.localeCompare(b, "de")), nfd: "ä".normalize("NFD").length, tz: typeof Intl === "object" ? Intl.DateTimeFormat().resolvedOptions().timeZone : null, off: new Date(2026, 6, 1).getTimezoneOffset() }));
  for (const c of ["L", "N", "C", "Cc", "Zl", "Default_Ignorable_Code_Point"]) await step("\\p{" + c + "}", () => String(new RegExp("\\p{" + c + "}", "u").test("a")));
  await step("fs", async () => { const fs = await import("node:fs"); const os = await import("node:os"); const d = fs.mkdtempSync(os.tmpdir() + "/p-"); fs.writeFileSync(d + "/a", "ä1"); fs.renameSync(d + "/a", d + "/b"); const r = fs.readFileSync(d + "/b", "utf-8"); const n = fs.readdirSync(d); fs.rmSync(d, { recursive: true }); return r + n + fs.existsSync(d) + os.homedir(); });
  await step("crypto", async () => { const c = await import("node:crypto"); return c.createHash("sha256").update("a").digest("hex").slice(0, 12) + c.randomBytes(4).length; });
  await step("zlib", async () => { const z = await import("node:zlib"); return String(z.inflateSync(z.deflateSync("hallo"))); });
  process.env.STEUER_DEMO = "1";
  const demo = await import("../../../app/src/core/config/demo.ts");
  await step("demo env", () => { demo.applyDemoEnv(); return process.env.STEUER_WORKSPACE!; });
  await step("seed demo", async () => { const m = await import("../../../app/src/core/actions/demo-seed.ts"); await m.ensureDemoSeeded(); return "ok"; });
  await step("home", async () => { const s = await import("../../../app/src/core/presenters/session.ts"); const h = await import("../../../app/src/core/presenters/home.ts"); const ses = s.createPresenterSession(); const e = ses.workspace.entities[0]; const home = await h.loadHome(ses, e, e.defaultYear); return JSON.stringify({ e: e.name, y: e.defaultYear, home }).slice(0, 700); });
  log("DONE");
}
Application.on("launch", () => setTimeout(() => void main(), 1500));
Application.run({ create: () => { const { Label } = require_core(); const l = new Label(); l.text = "probe"; return l; } });
import * as core from "@nativescript/core";
function require_core() { return core; }

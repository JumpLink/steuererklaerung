/**
 * A widget class of the desktop app also runs on Android, where its base class is another one: a NativeScript
 * view with members GTK does not have, such as `open`, `rows` or `left`. A member of ours with such a name
 * replaces it, and nothing says so: TypeScript checks the desktop's classes against GTK's types.
 *
 * This compares every class in `app/src/frontends/desktop` with the Android base class and names the clashes.
 */
import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DESKTOP = join(HERE, "../app/src/frontends/desktop");
const PROBE = join(HERE, "check-names-probe.ts");
const PROBE_TEXT = `import * as Adw from "@gjsify/adwaita-nativescript/adw";
import * as Gtk from "@gjsify/adwaita-nativescript/gtk";
export { Adw, Gtk };
`;

/** The classes of the Android port as TypeScript sees them; the probe file exists only in here. */
function portProgram() {
  const { config } = ts.readConfigFile(join(HERE, "tsconfig.json"), ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, HERE);
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (file, ...rest) =>
    file === PROBE ? ts.createSourceFile(file, PROBE_TEXT, options.target, true) : getSourceFile(file, ...rest);
  host.fileExists = (file) => file === PROBE || fileExists(file);
  host.readFile = (file) => (file === PROBE ? PROBE_TEXT : readFile(file));
  return ts.createProgram([PROBE], { ...options, noEmit: true }, host);
}

/** Resolves `Adw.Dialog` to the members of an instance, by name. Null for a class the port does not have. */
function portMembers() {
  const program = portProgram();
  const checker = program.getTypeChecker();
  const exportsOf = (symbol) => new Map(checker.getExportsOfModule(symbol).map((s) => [s.name, s]));
  const resolved = (symbol) => (symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol);
  const probe = exportsOf(checker.getSymbolAtLocation(program.getSourceFile(PROBE)));
  const namespaces = new Map([...probe].map(([name, symbol]) => [name, exportsOf(resolved(symbol))]));
  const seen = new Map();
  return (base) => {
    if (!seen.has(base)) {
      const [namespace, name] = base.split(".");
      const symbol = namespaces.get(namespace)?.get(name);
      const [made] = symbol ? checker.getTypeOfSymbol(resolved(symbol)).getConstructSignatures() : [];
      seen.set(base, made ? new Map(made.getReturnType().getProperties().map((p) => [p.name, p])) : null);
    }
    return seen.get(base);
  };
}

/** Every member a class declares itself: fields, methods, accessors and the fields its constructor declares. */
function ownNames(node) {
  return node.members.flatMap((member) => {
    if (ts.isConstructorDeclaration(member))
      return member.parameters.filter((p) => p.modifiers?.length).map((p) => p.name.getText());
    const isStatic = member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
    return member.name && !isStatic ? [member.name.getText()] : [];
  });
}

function baseOf(node) {
  const clause = node.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword);
  const base = clause?.types[0].expression.getText() ?? "";
  return /^(Adw|Gtk)\.\w+$/.test(base) ? base : null;
}

const membersOf = portMembers();
const problems = [];
let checked = 0;
for (const entry of readdirSync(DESKTOP, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !entry.name.endsWith(".ts") || /\.(d|story|d\.blp)\.ts$/.test(entry.name)) continue;
  const file = join(entry.parentPath, entry.name);
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  source.forEachChild((node) => {
    const base = ts.isClassDeclaration(node) ? baseOf(node) : null;
    if (!base) return;
    checked++;
    const theirs = membersOf(base);
    if (!theirs) {
      problems.push(`${relative(DESKTOP, file)}: Android has no ${base} for ${node.name?.text}`);
      return;
    }
    for (const name of ownNames(node)) {
      const member = theirs.get(name);
      if (!member || name.startsWith("vfunc_")) continue;
      const from = member.declarations?.[0]?.getSourceFile().fileName ?? "?";
      problems.push(`${relative(DESKTOP, file)}: ${node.name?.text}.${name} replaces the one of ${base} (${basename(from)})`);
    }
  });
}

if (checked === 0) problems.push(`no widget class found in ${DESKTOP}`);
if (problems.length > 0) {
  console.error(`check-names: these members need another name:\n${problems.map((p) => `  ${p}`).join("\n")}`);
  process.exit(1);
}
console.log(`check-names: ${checked} widget classes, no member hides one of Android's.`);

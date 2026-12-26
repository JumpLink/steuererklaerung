#!/usr/bin/env node
// The window has one way to the core: it reads through `reads` (frontends/desktop/read) and writes through
// `runAction`. Then the same views also run where the core is not in their process, as in a browser.
//
// A file of the desktop may import a core module only if that module, with everything it imports, needs no
// computer under it: no node:, no gi:, no database; and never the store itself. What still breaks the rule is listed in
// dev/core-access.json; the list may only get shorter. `--write` writes it anew.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'src');
const DESKTOP = join(SRC, 'frontends/desktop');
const CORE = join(SRC, 'core');
const LIST = join(ROOT, 'dev/core-access.json');

/** Modules only a computer has. The store is SQLite. */
const COMPUTER = /^(?:node:|gi:|@gjsify\/|@steuererklaerung\/(?:store|eric)$|koffi$|@anthropic-ai\/)/;
const STORE = '@steuererklaerung/store';
/** The two ways themselves: another build puts its own transport in their place. */
const WAYS = new Set(['core/commands/catalog/run.ts']);
/** Runs beside the core, never in a browser. */
const BESIDE_THE_CORE = /^frontends\/desktop\/(?:read\/(?:api|queries|reader)|main|data\/session)\.ts$/;

/** What a module imports when it runs: neither types nor an import() inside a function. */
const imports = new Map();
function importsOf(file) {
    const known = imports.get(file);
    if (known) return known;
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const found = [];
    for (const [, kind, what = '', from] of code.matchAll(
        /^(import|export)\b(?!\s+type\b)\s*([^'";]*?)(?:\bfrom\s*)?'([^']+)';/gm,
    )) {
        const names = /\{([\s\S]*)\}/
            .exec(what)?.[1]
            .split(',')
            .map((n) => n.trim())
            .filter(Boolean);
        const onlyTypes = names?.length && names.every((n) => n.startsWith('type ')) && !/^[^{]*\w[^{]*\{/.test(what);
        if (!onlyTypes) found.push({ kind, from });
    }
    imports.set(file, found);
    return found;
}

/** The way from a module to something only a computer has, or null. */
const ways = new Map();
function needsComputer(file, open = new Set()) {
    if (ways.has(file)) return ways.get(file);
    if (open.has(file)) return null;
    open.add(file);
    let way = null;
    for (const { from } of importsOf(file)) {
        if (COMPUTER.test(from)) way = [from];
        else if (from.startsWith('.')) {
            const next = resolve(dirname(file), from);
            const rest = next.endsWith('.ts') && existsSync(next) ? needsComputer(next, open) : null;
            if (rest) way = [relative(SRC, next), ...rest];
        }
        if (way) break;
    }
    open.delete(file);
    // Inside a circle the answer depends on where the walk began; only a full one is kept.
    if (way || open.size === 0) ways.set(file, way);
    return way;
}

function* sources(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) yield* sources(path);
        else if (/(?<!\.d|\.d\.blp|\.test)\.ts$/.test(entry.name)) yield path;
    }
}

const now = {};
const reasons = new Map();
for (const file of sources(DESKTOP)) {
    const name = relative(SRC, file);
    if (BESIDE_THE_CORE.test(name)) continue;
    const direct = new Set();
    for (const { from } of importsOf(file)) {
        if (from === STORE) {
            direct.add(STORE);
            reasons.set(STORE, 'a database');
        }
        const target = from.startsWith('.') ? resolve(dirname(file), from) : '';
        if (!target.startsWith(CORE + '/')) continue;
        const module = relative(SRC, target);
        const way = WAYS.has(module) ? null : needsComputer(target);
        if (!way) continue;
        direct.add(module);
        reasons.set(module, way.at(-1));
    }
    if (direct.size) now[name] = [...direct].sort();
}

const sorted = Object.fromEntries(Object.entries(now).sort(([a], [b]) => (a < b ? -1 : 1)));
const count = Object.values(now).flat().length;
if (process.argv.includes('--write')) {
    writeFileSync(LIST, `${JSON.stringify(sorted, null, 4)}\n`);
    console.log(`core access: ${count} direct imports in ${Object.keys(now).length} files written down`);
    process.exit(0);
}

const listed = JSON.parse(readFileSync(LIST, 'utf8'));
const has = (list, name, module) => list[name]?.includes(module) ?? false;
const added = Object.entries(now).flatMap(([n, ms]) => ms.filter((m) => !has(listed, n, m)).map((m) => [n, m]));
const gone = Object.entries(listed).flatMap(([n, ms]) => ms.filter((m) => !has(now, n, m)).map((m) => [n, m]));
for (const [name, module] of added) {
    console.error(`src/${name}: imports ${module}, which needs ${reasons.get(module)}. Read it through`);
    console.error(
        '  `reads` (frontends/desktop/read/queries.ts), write it through runAction, or move the pure part out.',
    );
}
for (const [name, module] of gone)
    console.error(`dev/core-access.json: src/${name} no longer imports ${module}. Take the entry out (--write).`);
if (added.length || gone.length) process.exit(1);
console.log(`core access: ok, ${count} direct imports in ${Object.keys(now).length} files still to go`);

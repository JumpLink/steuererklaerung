#!/usr/bin/env node
// Every `=> $handler()` in a .blp must name a method that exists on the class beside it, and every
// `$BhWidget` inside a template must be a class GtkBuilder can build.
//
// WHY THIS EXISTS, measured 2026-08-23: renaming `_onCloseClicked` to `_onCloseClickedBROKEN` while
// `assistent-panel.blp` still said `clicked => $_onCloseClicked()` produced NO error and NO warning.
// The bundle built, the app launched, the screenshot succeeded — and the close button silently did
// nothing. Nothing else in the toolchain sees this: it is not a type (the .blp is a string to
// TypeScript), it is not a lint finding, and GtkBuilder does not treat an unresolvable handler as
// fatal. A screenshot cannot see it either, because a template with an unconnected button renders
// exactly like one with a connected button.
//
// The second half, measured 2026-12-26: a template held a `$BhNextRow`, whose constructor took a line
// and a subtitle. GtkBuilder passes something else there, the constructor threw, and the transaction
// sheet did not open for a payment that may be a refund. Types and build were clean. So a class used
// inside a template takes no constructor arguments, and the code beside the template imports it as a
// value: an `import type` is erased, and the class is then never registered.
//
// The check is deliberately syntactic and local: for each `<name>.blp`, read `<name>.ts` beside it
// and require a member of that name. That misses a handler inherited from a base class, which this
// app does not do; it would rather be extended the day it does than be silent now.
//
// Candidate to move into gjsify, where every Blueprint consumer would get it. Not yet: a capability
// cannot be used by a consumer before it is published, which this workspace has just paid to learn.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';

const ROOT = join(import.meta.dirname, '..', 'src');

/** Every file under `dir` whose name ends in `ending`, recursively. */
function files(dir, ending) {
    const out = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...files(full, ending));
        else if (entry.endsWith(ending)) out.push(full);
    }
    return out;
}

// `clicked => $_onSave()` / `notify::active => $_onToggled(swap)`. The handler name is what follows
// the `$`; Blueprint allows a trailing argument list we do not care about.
const HANDLER = /=>\s*\$([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;

// `$BhFactRow account {`, `header-suffix: $BhGlossaryHelp help {}`: a class of ours inside a template.
const CHILD = /(template\s+)?\$(Bh[A-Za-z0-9]*)\s*([a-z_][a-z0-9_]*\s*)?\{/g;

/**
 * Strip comments before matching.
 *
 * Found by this check's own first run: a comment in `assistent-panel.blp` that DOCUMENTS the
 * convention (`clicked => $_onX()`) was reported as an unresolvable handler. A checker that flags
 * prose about itself is a checker people switch off.
 */
function stripComments(source) {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

// The browser's own elements share some names with our widgets (`BhChart`) and are never in a template.
const ELEMENTS = join(ROOT, 'frontends', 'web', 'client');

/** Every widget class of ours: name → { file, body }. */
const classes = new Map();
/** GObject knows one class per name: registering a second one throws while the app starts. */
const twice = [];
for (const file of files(ROOT, '.ts')) {
    if (file.startsWith(ELEMENTS)) continue;
    const code = readFileSync(file, 'utf-8');
    for (const match of code.matchAll(/^export class (Bh[A-Za-z0-9]*)/gm)) {
        const [body] = code.slice(match.index).split(/^\}/m);
        const other = classes.get(match[1]);
        if (other) twice.push(`${file}: \`${match[1]}\` is already the name of a class in ${other.file}`);
        classes.set(match[1], { file, body });
    }
}

/** Does `code` import `name` from its module so that the import is still there at run time? */
function importsAsValue(code, name, file) {
    for (const [, what, from] of code.matchAll(/^import\s+(?:([^;'"]*?)\s+from\s+)?['"]([^'"]+)['"];/gm)) {
        if (basename(from) !== basename(file)) continue;
        if (what === undefined) return true;
        if (/^type\s/.test(what)) continue;
        const names = what.replace(/[{}]/g, '').split(',');
        if (names.some((n) => n.trim() !== '' && !n.trim().startsWith('type '))) return true;
    }
    return false;
}

/** Why GtkBuilder cannot build `name` for the template whose code is `code`; null when it can. */
function unbuildable(name, code) {
    const widget = classes.get(name);
    if (!widget) return 'is not an exported class';
    if (/^\s+constructor\(\s*[^)\s]/m.test(widget.body)) return 'has a constructor that takes arguments';
    if (!importsAsValue(code, name, widget.file)) return `needs \`import './${basename(widget.file)}'\``;
    return null;
}

const problems = [...twice];
for (const blp of files(ROOT, '.blp')) {
    const source = stripComments(readFileSync(blp, 'utf-8'));
    const handlers = new Set([...source.matchAll(HANDLER)].map((m) => m[1]));
    const children = new Set([...source.matchAll(CHILD)].filter((m) => !m[1]).map((m) => m[2]));
    if (handlers.size + children.size === 0) continue;

    const ts = join(dirname(blp), `${basename(blp, '.blp')}.ts`);
    let code;
    try {
        code = readFileSync(ts, 'utf-8');
    } catch {
        problems.push(`${blp}: names ${handlers.size} handler(s) but has no ${basename(ts)} beside it`);
        continue;
    }
    for (const name of handlers) {
        // A method declaration, however it is spelled: `name(`, `private name(`, `async name(`.
        if (
            !new RegExp(
                `(^|[\\s;{])(private\\s+|protected\\s+|public\\s+|static\\s+|async\\s+)*${name}\\s*\\(`,
                'm',
            ).test(code)
        ) {
            problems.push(`${blp}: \`=> $${name}()\` has no matching method in ${basename(ts)}`);
        }
    }
    for (const name of children) {
        const why = unbuildable(name, code);
        if (why) problems.push(`${blp}: \`$${name}\` ${why}`);
    }
}

if (problems.length > 0) {
    console.error(`check-blp-handlers: ${problems.length} fault(s) in templates:\n`);
    for (const p of problems) console.error(`  - ${p}`);
    console.error(
        '\nNone of this is an error to GtkBuilder: the widget is built and the app runs, but the control\n' +
            'silently does nothing, or the part is missing and the code meets null. Make the two agree.',
    );
    process.exitCode = 1;
} else {
    console.log(
        'check-blp-handlers: every template handler resolves, and every widget of ours in a template can be built.',
    );
}

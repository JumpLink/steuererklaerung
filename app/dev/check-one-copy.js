#!/usr/bin/env node
// Every `@gjsify/*` and `@lotsman/*` package is there once. A published package that names an exact gjsify version
// brings its own copy of the runtime, and then the programs carry two: larger, and with two sets of module state.
// The fix is a newer version of the package that brings the copy, never an alias here.
import { readFileSync } from 'node:fs';

const lock = JSON.parse(readFileSync(new URL('../../gjsify-lock.json', import.meta.url), 'utf8'));
const copies = new Map();
for (const [path, { version }] of Object.entries(lock.packages)) {
    const name = path.split('node_modules/').at(-1);
    if (!path.includes('node_modules/') || !/^@(gjsify|lotsman)\//.test(name)) continue;
    copies.set(name, [...(copies.get(name) ?? []), `${version} in ${path}`]);
}
const doubled = [...copies].filter(([, places]) => places.length > 1);
if (copies.size === 0) throw new Error('check-one-copy: no @gjsify package found, has the lock file another shape?');
for (const [name, places] of doubled) console.error(`${name}:\n  ${places.join('\n  ')}`);
if (doubled.length > 0) {
    console.error(`check-one-copy: ${doubled.length} package(s) more than once.`);
    process.exit(1);
}
console.log(`check-one-copy: ${copies.size} packages, each once.`);

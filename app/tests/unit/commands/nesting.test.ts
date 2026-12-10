/**
 * The no-nesting rule (ADR 0006 step 1d): a core action NEVER calls the command layer.
 *
 * A command runs inside the command layer. If a core action ran a command too, a command would
 * nest inside a command — the ledger's transaction inside itself, the journal inside the journal.
 * The layer serialises commands per process; a nested one would wait for the outer one to finish,
 * and the outer one would wait for the nested one. A deadlock, not a bug.
 *
 * So the rule is checked, not remembered: this test scans the core's action modules and the
 * shared packages for an import of the catalog or a call of `executeCommand`/`runAction`, and
 * fails if it finds one. The catalog itself is the ONE place that may know the layer — and it
 * wraps core actions, it does not get called by them.
 */
import { describe, expect, it } from '@gjsify/unit';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const APP_DIR = process.cwd();
const REPO_DIR = join(APP_DIR, '..');

/** The directories the rule covers: the core's actions and every shared package's sources. */
function scanRoots(): { dir: string; label: string }[] {
    const roots: { dir: string; label: string }[] = [];

    const actions = join(APP_DIR, 'src', 'core', 'actions');
    if (existsSync(actions)) roots.push({ dir: actions, label: 'app/src/core/actions' });

    const packages = join(REPO_DIR, 'packages');
    if (existsSync(packages)) {
        for (const name of readdirSync(packages)) {
            const src = join(packages, name, 'src');
            if (existsSync(src) && statSync(src).isDirectory()) {
                roots.push({ dir: src, label: `packages/${name}/src` });
            }
        }
    }
    return roots;
}

/** Every `.ts` file under a directory, recursively. */
function tsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) out.push(...tsFiles(path));
        else if (entry.endsWith('.ts')) out.push(path);
    }
    return out;
}

/** The commands layer's entry points a core action must not reach for. */
const FORBIDDEN_IMPORTS = [
    /from\s+['"][^'"]*core\/commands\/catalog[^'"]*['"]/,
    /from\s+['"][^'"]*commands\/catalog[^'"]*['"]/,
];
const FORBIDDEN_CALLS = [/\bexecuteCommand\s*\(/, /\brunAction\s*\(/];

export default async () => {
    await describe('no nesting', async () => {
        await it('keeps the core actions and the packages out of the command layer', async () => {
            const offenders: string[] = [];
            const roots = scanRoots();
            expect(roots.length).toBeGreaterThan(1);

            for (const { dir, label } of roots) {
                for (const file of tsFiles(dir)) {
                    const source = readFileSync(file, 'utf8');
                    const relative = file.startsWith(REPO_DIR) ? file.slice(REPO_DIR.length + 1) : file;
                    for (const pattern of FORBIDDEN_IMPORTS) {
                        if (pattern.test(source)) {
                            offenders.push(`${relative} imports the command catalog (${pattern})`);
                        }
                    }
                    for (const pattern of FORBIDDEN_CALLS) {
                        // The definition itself counts only in the catalog — but the catalog lives
                        // under `core/commands`, which is not one of the scanned roots, so every
                        // hit here is a violation.
                        if (pattern.test(source)) {
                            offenders.push(`${relative} calls the command layer (${pattern})`);
                        }
                    }
                }
            }
            expect(offenders).toStrictEqual([]);
        });

        await it('scans the directories the rule names', async () => {
            const labels = scanRoots().map((r) => r.label);
            expect(labels.includes('app/src/core/actions')).toBe(true);
            expect(labels.some((l) => l.startsWith('packages/'))).toBe(true);
        });
    });
};

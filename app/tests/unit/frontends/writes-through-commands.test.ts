/**
 * A frontend changes something only through the command layer. A direct call to a core writer leaves no
 * journal row, and on a copy of the books it changes the copy behind the main device's back.
 */
import { describe, expect, it } from '@gjsify/unit';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['src/frontends/web', 'src/frontends/desktop'];

/** The first word of a function that changes something. */
const WRITER =
    /^(add|analyze|apply|cancel|clear|confirm|connect|create|delete|finalize|import|mark|patch|record|remove|run|save|send|setup|store|sync|undo|update|write)[A-Z]/;

/** What only sounds like a writer, and the few calls that are no command, with the reason. */
const ALLOWED = new Set([
    'runAction',
    'createAppContext',
    'createPresenterSession',
    // The process's own start.
    'applyDemoEnv',
    'applyPathEnv',
    'applyEricHome',
    // The timer of the background sync. Its runners change the books on the main device only.
    'createDemoRunners',
    'createRunners',
    'createSyncService',
    'syncEntityInfo',
    'syncStatus',
    'setupGapFingerprint',
    'setupGaps',
    // A backup reads the books and writes beside them.
    'runConfiguredBackup',
    // Sends the mail the person sees in the dialog; `record_invoice_sent` notes it on the invoice.
    'sendInvoiceEmail',
]);

/** The functions a source file imports from the core, without the types. */
function coreImports(source: string): string[] {
    return [...source.matchAll(/import (?!type)\{([^}]*)\} from '(?:\.\.\/)+core\/[^']+'/g)].flatMap((m) =>
        m[1]
            .split(',')
            .map((part) => part.trim())
            .filter((part) => part && !part.startsWith('type '))
            .map((part) => part.split(' as ')[0]),
    );
}

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'client' ? [] : sources(path);
        return entry.name.endsWith('.ts') ? [path] : [];
    });
}

export default async () => {
    await describe('the frontends write through the command layer', async () => {
        await it('finds the writer in an import', async () => {
            const source = "import { type SaveInput, loadX, saveX as s } from '../../core/actions/x.ts';";
            expect(coreImports(source).filter((n) => WRITER.test(n))).toStrictEqual(['saveX']);
        });

        await it('imports no writer of the core', async () => {
            const direct = ROOTS.flatMap(sources).flatMap((path) =>
                coreImports(readFileSync(path, 'utf-8'))
                    .filter((name) => WRITER.test(name) && !ALLOWED.has(name))
                    .map((name) => `${path}: ${name}`),
            );
            expect(direct).toStrictEqual([]);
        });
    });
};

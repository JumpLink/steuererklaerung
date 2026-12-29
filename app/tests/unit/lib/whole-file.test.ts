/** Files that are there whole or not at all, and the copy of a folder that is complete once its last file appears. */
import { describe, expect, it } from '@gjsify/unit';
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { copyWhole, writeWhole } from '../../../src/core/lib/whole-file.ts';

const mode = (path: string) => statSync(path).mode & 0o777;

async function inFolder(run: (dir: string) => void): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), 'whole-file-'));
    try {
        run(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

export default async () => {
    await describe('files written whole', async () => {
        await it('replaces the content and leaves nothing beside it', async () =>
            inFolder((dir) => {
                const file = join(dir, 'a.json');
                writeWhole(file, 'a long first content');
                writeWhole(file, 'ü');
                expect(readFileSync(file, 'utf-8')).toBe('ü');
                writeWhole(file, new Uint8Array([1, 2, 3]));
                expect([...readFileSync(file)]).toStrictEqual([1, 2, 3]);
                expect(readdirSync(dir)).toStrictEqual(['a.json']);
            }));

        await it('keeps the permissions of a file, unless others are given', async () =>
            inFolder((dir) => {
                const file = join(dir, 'secret');
                writeFileSync(file, 'x');
                chmodSync(file, 0o600);
                writeWhole(file, 'y');
                expect(mode(file)).toBe(0o600);
                writeWhole(file, 'z', { mode: 0o640 });
                expect(mode(file)).toBe(0o640);
            }));

        await it('writes to where a link leads', async () =>
            inFolder((dir) => {
                writeFileSync(join(dir, 'real'), 'old');
                symlinkSync(join(dir, 'real'), join(dir, 'link'));
                writeWhole(join(dir, 'link'), 'new');
                expect(lstatSync(join(dir, 'link')).isSymbolicLink()).toBe(true);
                expect(readFileSync(join(dir, 'real'), 'utf-8')).toBe('new');
            }));

        await it('leaves the old file and no rest when it cannot write', async () =>
            inFolder((dir) => {
                mkdirSync(join(dir, 'taken', 'full'), { recursive: true });
                expect(() => writeWhole(join(dir, 'taken'), 'x')).toThrow();
                expect(readdirSync(dir)).toStrictEqual(['taken']);
            }));

        await it('copies a folder with everything in it', async () =>
            inFolder((dir) => {
                mkdirSync(join(dir, 'from', 'data'), { recursive: true });
                writeFileSync(join(dir, 'from', 'main.json'), '{}');
                writeFileSync(join(dir, 'from', 'data', 'one'), '1');
                writeFileSync(join(dir, 'from', 'data', 'main.json'), 'another file of that name');
                mkdirSync(join(dir, 'to'));
                copyWhole(join(dir, 'from'), join(dir, 'to'), 'main.json');
                expect(readFileSync(join(dir, 'to', 'main.json'), 'utf-8')).toBe('{}');
                expect(readFileSync(join(dir, 'to', 'data', 'one'), 'utf-8')).toBe('1');
                expect(existsSync(join(dir, 'to', 'data', 'main.json'))).toBe(true);
            }));
    });
};

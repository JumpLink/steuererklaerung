/** A chosen file is a name and its contents, wherever it lies. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import Gio from '@girs/gio-2.0';
import { describe, expect, it } from '@gjsify/unit';

import { fromBase64, toBase64 } from '../../../src/core/lib/base64.ts';
import { chosenFile } from '../../../src/frontends/desktop/views/chosen-file.ts';

export default async () => {
    await describe('chosenFile', async () => {
        await it('gives the name and the contents', async () => {
            const dir = mkdtempSync(join(tmpdir(), 'chosen-file-'));
            const bytes = new Uint8Array([0, 0xff, 0x0a, 0x80]);
            writeFileSync(join(dir, 'Beleg Mai.pdf'), bytes);
            try {
                const file = chosenFile(Gio.File.new_for_path(join(dir, 'Beleg Mai.pdf')));
                expect(file.filename).toBe('Beleg Mai.pdf');
                expect([...(await file.read())]).toStrictEqual([...bytes]);
            } finally {
                rmSync(dir, { recursive: true, force: true });
            }
        });

        await it('fails when the file is gone, and not before it is read', async () => {
            const file = chosenFile(Gio.File.new_for_path('/nowhere/gone.pdf'));
            let failed = false;
            await file.read().catch(() => (failed = true));
            expect(failed).toBe(true);
        });
    });

    await describe('base64', async () => {
        await it('keeps every byte, also of more than one chunk', async () => {
            const bytes = Uint8Array.from({ length: 0x8000 * 2 + 5 }, (_, i) => i % 256);
            expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
            expect([...fromBase64(toBase64(bytes))]).toStrictEqual([...bytes]);
        });
    });
};

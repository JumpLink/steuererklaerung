/** When the settings warn that an address is not encrypted. */
import { describe, expect, it } from '@gjsify/unit';

import { isUnencrypted } from '../../../src/core/lib/unencrypted.ts';

export default async () => {
    await describe('an address without encryption', async () => {
        await it('is one with http that leaves the computer', async () => {
            for (const address of ['http://192.168.1.5:8000', ' http://paperless.local/ ', 'HTTP://paperless.example'])
                expect(isUnencrypted(address)).toBe(true);
        });

        await it('is not https, not this computer, and nothing half typed', async () => {
            const fine = ['https://paperless.example', 'http://localhost:8000', 'http://127.0.0.1', 'http://[::1]:8000'];
            for (const address of [...fine, '', 'http:', 'http://', 'paperless.example', 'ftp://paperless.example'])
                expect(isUnencrypted(address)).toBe(false);
        });
    });
};

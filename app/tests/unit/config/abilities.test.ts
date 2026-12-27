import { afterEach, describe, expect, it } from '@gjsify/unit';

import { can, limitAbilities } from '../../../src/core/config/abilities.ts';

export default async () => {
    await describe('abilities: what the device under the app can do', async () => {
        afterEach(() => limitAbilities());

        await it('has everything until something is taken away', () => {
            expect([can('pairing'), can('folders')]).toStrictEqual([true, true]);
        });

        await it('takes away only what was named, and forgets an earlier limit', () => {
            limitAbilities({ folders: false });
            limitAbilities({ pairing: false });
            expect([can('pairing'), can('folders')]).toStrictEqual([false, true]);
        });
    });
};

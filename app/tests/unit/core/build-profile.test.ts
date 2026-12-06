import { describe, expect, it } from '@gjsify/unit';

import { BASE_APP_ID, appIdFor } from '../../../src/core/build-profile.ts';

export default async () => {
    await describe('build profile application id', async () => {
        await it('the default profile keeps the canonical id', async () => {
            expect(appIdFor('default')).toBe('eu.jumplink.Steuererklaerung');
            expect(BASE_APP_ID).toBe('eu.jumplink.Steuererklaerung');
        });

        await it('the development profile is <id>.Devel, idempotently', async () => {
            expect(appIdFor('development')).toBe('eu.jumplink.Steuererklaerung.Devel');
            expect(appIdFor('development', 'eu.jumplink.Steuererklaerung.Devel')).toBe(
                'eu.jumplink.Steuererklaerung.Devel',
            );
        });
    });
};

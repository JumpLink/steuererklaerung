/**
 * The catalog actions for what others reported to the tax administration about a person. Only the person
 * asks ELSTER for it, because it opens everything the certificate can see. What was fetched may be read.
 */

import { z } from 'zod';

import { fetchPrefilledData, listPrefilledData } from '../../actions/prefilled-data.ts';
import { taxOfficeSender } from '../../actions/tax-office-sender.ts';
import { resolveElsterPin } from '../../elster/pin.ts';
import { defineCatalogAction } from './group.ts';

const ofYear = z.object({
    entityId: z.string().min(1).describe('The person: an entity with an income tax return.'),
    year: z.number().int().min(2000).max(2100).describe('The tax year.'),
});

/** The actions of this module, in the order the catalog registers them. */
export function listPrefilledDataActions() {
    return Object.values(PREFILLED_DATA_ACTIONS);
}

const PREFILLED_DATA_ACTIONS = {
    fetch_prefilled_data: defineCatalogAction({
        group: 'filing',
        name: 'fetch_prefilled_data',
        description:
            'Fetch from ELSTER what employers, insurers and agencies reported about a person for a year: the wage statement, benefits, insurance contributions, pensions. Nothing is submitted and no value is changed; the answer says what differs from the income tax data. The certificate has to be registered with the tax ID of the person.',
        schemaVersion: 1,
        input: ofYear.extend({
            keystorePath: z
                .string()
                .optional()
                .describe('The certificate file. Omit for the one of the business this person runs alone.'),
            pin: z
                .string()
                .optional()
                .describe(
                    'The certificate PIN, used for this call only and never stored. Without it, the one from ELSTER_PIN or the keyring is used.',
                ),
        }),
        personOnly: true,
        personOnlyReason: 'It opens what the tax administration knows about the person, with their certificate.',
        effects: 'external',
        // From another device the person types the PIN each time, and the main device asks ELSTER.
        onCopy: 'sealed',
        requiresCapability: 'electronicFiling',
        run: ({ pin, ...input }) => {
            const keystore = input.keystorePath ?? taxOfficeSender(input.entityId).keystorePath ?? '';
            return fetchPrefilledData({ ...input, pin: resolveElsterPin(pin, keystore).pin });
        },
    }),

    list_prefilled_data: defineCatalogAction({
        group: 'filing',
        name: 'list_prefilled_data',
        description:
            'Read what was fetched from ELSTER for a person and a year with fetch_prefilled_data: each receipt with who reported it and its values, and as proposals what differs from the income tax data. proposals name the field, what is entered now and what was reported; save_est_jahr writes it (vorsorge and lohnersatz are blocks of their own). notes say what is not proposed. Read-only.',
        schemaVersion: 1,
        input: ofYear,
        effects: 'read',
        network: false,
        run: ({ entityId, year }) => listPrefilledData(entityId, year),
    }),
};

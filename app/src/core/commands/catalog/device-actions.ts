/**
 * The catalog actions of the paired devices (ADR 0006 step 2, issue #293).
 *
 * Every write here is person-only: it decides which other devices may reach this instance. Showing
 * a pairing code is not an action, because the code has to be on screen while the call still waits;
 * the running node shows it (`steuer serve --pair`, the app's dialog).
 */

import { z } from 'zod';

import { listDevices, pairWithCode, revokeDevice, updateDevice } from '../../devices/manage.ts';
import type { ActionDefinition } from '../registry.ts';
import { defineCatalogAction } from './group.ts';

const REASON = 'It decides which other devices may reach the data of this instance.';

const device = z.string().min(1).describe('The device: its id, a unique start of the id, or its name.');

const ACTIONS: ActionDefinition[] = [
    defineCatalogAction({
        group: 'workspace',
        name: 'list_devices',
        description:
            'List the devices paired with this instance: name, whether it is connected now, when it was last seen, its app version and whether it was revoked. Also says whether the device node of this instance runs. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => listDevices(),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'pair_device',
        description:
            'Pair this instance with another one, using the pairing code the other one shows. Both keep the key of the other afterwards; no data moves. Returns the id and the name of the paired device.',
        schemaVersion: 1,
        input: z.object({
            pairingSecret: z
                .string()
                .min(1)
                .describe('The pairing code the other device shows (gjsify-peer:…); good once, for five minutes.'),
        }),
        effects: 'external',
        personOnly: true,
        personOnlyReason: REASON,
        run: (input) => pairWithCode(input.pairingSecret),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'update_device',
        description:
            'Rename a paired device, or add or remove an address it is reached at (a VPN address, a port forward). Returns the id, the name and the addresses of the device.',
        schemaVersion: 1,
        input: z.object({
            device,
            name: z.string().optional().describe('The new name.'),
            addAddress: z.string().optional().describe('An address to add, as host:port.'),
            removeAddress: z.string().optional().describe('An address to remove, as host:port.'),
        }),
        effects: 'local',
        personOnly: true,
        personOnlyReason: REASON,
        idempotent: true,
        run: ({ device: query, ...change }) => updateDevice(query, change),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'revoke_device',
        description:
            'Refuse a paired device from now on: its connection closes and it is not let in again until it is paired anew. It keeps the data it already has. Returns the id and the name of the device.',
        schemaVersion: 1,
        input: z.object({ device }),
        effects: 'local',
        personOnly: true,
        personOnlyReason: REASON,
        destructive: true,
        idempotent: true,
        run: (input) => revokeDevice(input.device),
    }),
];

export function listDeviceActions(): ActionDefinition[] {
    return ACTIONS;
}

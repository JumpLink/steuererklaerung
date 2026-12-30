/**
 * The catalog actions of the paired devices (ADR 0006 step 2, issue #293).
 *
 * Every write here is person-only: it decides which other devices may reach this instance. Showing
 * a pairing code is not an action, because the code has to be on screen while the call still waits;
 * the running node shows it (`steuer serve --pair`, the app's dialog).
 */

import { z } from 'zod';

import { listDevices, pairWithCode, revokeDevice, updateDevice } from '../../devices/manage.ts';
import { becomeMainDevice, discardChange, joinDevice, pendingChanges, syncStatus } from '../../vault/manage.ts';
import { setSharedFolder } from '../../vault/folder-config.ts';
import type { ActionDefinition } from '../registry.ts';
import { defineCatalogAction } from './group.ts';

const BOOKS_REASON = 'It decides on which device the books are changed.';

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
        onCopy: 'here',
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
        onCopy: 'here',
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
        onCopy: 'here',
        personOnly: true,
        personOnlyReason: REASON,
        destructive: true,
        idempotent: true,
        run: (input) => revokeDevice(input.device),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'get_sync_status',
        description:
            'Say what this device is among the paired ones: the main device (the only one that changes the books), a server or a client that hold a copy. For a copy also which state it holds, since when, whether a newer one is coming in and what went wrong last. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => syncStatus(),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'list_pending_changes',
        description:
            'List the changes made on this device that the main device has not confirmed yet, or refused: what was entered, the state (queued, sent, accepted, conflict, rejected, not-shared) and the reason of a refusal. Empty on the main device. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => pendingChanges(),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'discard_pending_change',
        description:
            'Drop a change that waits for the main device or that it refused, together with the waiting ones that build on it. A change that is already on its way cannot be dropped. Returns the ids of the dropped changes.',
        schemaVersion: 1,
        input: z.object({ id: z.uuid().describe('The id of the change, from list_pending_changes.') }),
        effects: 'external',
        onCopy: 'here',
        personOnly: true,
        personOnlyReason: 'It gives up work the person entered on this device.',
        destructive: true,
        run: (input) => discardChange(input.id),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'join_device',
        description:
            'Take over the books of a paired device: this device then holds a copy, as a client or as a server that also keeps older states and passes them on. What is here now is backed up first and then replaced. Returns the role, the joined device and the path of the backup.',
        schemaVersion: 1,
        input: z.object({
            device,
            role: z
                .enum(['client', 'server'])
                .default('client')
                .describe('client: a device to work with. server: always on, passes the books on to the others.'),
        }),
        effects: 'external',
        onCopy: 'here',
        personOnly: true,
        personOnlyReason: BOOKS_REASON,
        destructive: true,
        run: (input) => joinDevice(input.device, input.role),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'become_main_device',
        description:
            'Make this device the main device of the books it holds a copy of, because the former one is gone or should no longer be it. The former main device stops changing the books as soon as the two meet; what it changed after the last state it handed out is not in the books. Every other device joins this one afterwards.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'external',
        onCopy: 'here',
        personOnly: true,
        personOnlyReason: BOOKS_REASON,
        destructive: true,
        run: () => becomeMainDevice(),
    }),
    defineCatalogAction({
        group: 'workspace',
        name: 'set_shared_folder',
        description:
            'Let the paired devices also exchange the books through a folder they both see: a network share, a USB stick, or a folder that Syncthing or a Nextcloud client keeps equal. They need not be on at the same time. The main device leaves the books there, a copy its changes, everything encrypted for the paired devices. Set it on every device, each with its own path to the folder; the devices have to connect directly once afterwards. Without a folder the exchange stops, and what lies there stays. Returns the folder.',
        schemaVersion: 1,
        input: z.object({
            folder: z.string().min(1).nullable().describe('The full path of the folder, or null for none.'),
        }),
        effects: 'local',
        onCopy: 'here',
        personOnly: true,
        personOnlyReason: 'It decides where a copy of the books is kept.',
        idempotent: true,
        run: ({ folder }) => setSharedFolder(folder),
    }),
];

export function listDeviceActions(): ActionDefinition[] {
    return ACTIONS;
}

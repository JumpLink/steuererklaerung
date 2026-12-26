/** Who checks and sends the returns: this device, or the main device whose books this one holds a copy of. */

import type { ActionDefinition } from '../commands/registry.ts';
import { syncStatus } from '../vault/manage.ts';
import { askMainDevice } from '../vault/send.ts';

/** The page waits for this answer, so it does not wait long. */
const ERIC_ANSWER_MS = 8_000;

/** The read as the main device knows it. Named here: the whole catalogue would come along otherwise. */
export const ERIC_STATUS_READ: Pick<ActionDefinition, 'name' | 'schemaVersion'> = {
    name: 'read_eric_status',
    schemaVersion: 1,
};

/** The main device, which checks and sends the returns when this device holds a copy of the books. */
export interface SendingDevice {
    name: string;
    /** The ERiC there. Null while the main device cannot be asked. */
    eric: { available: boolean; label: string } | null;
}

/** Who sends the returns, when it is not this device. */
export async function sendingDevice(entityId: string): Promise<SendingDevice | null> {
    const { role, mainDevice, progress } = syncStatus();
    if (role === 'main') return null;
    // Behind a server its name is not known here, only its id.
    const name = mainDevice && mainDevice.name !== mainDevice.id ? mainDevice.name : '';
    if (!progress?.source) return { name, eric: null };
    try {
        const eric = await askMainDevice(ERIC_STATUS_READ, { entityId }, 'desktop', { waitMs: ERIC_ANSWER_MS });
        return { name, eric: eric as SendingDevice['eric'] };
    } catch (err) {
        console.error(`[app] ERiC on the main device: ${err instanceof Error ? err.message : String(err)}`);
        return { name, eric: null };
    }
}

/** The other devices of the person, what this one is among them, and the changes on their way. */

import { DeviceFiles } from '../devices/files.ts';
import { listDevices, type DeviceOverview } from '../devices/manage.ts';
import { pendingChanges, syncStatus, type PendingChange, type SyncStatus } from '../vault/manage.ts';

export interface DevicesPage {
    overview: DeviceOverview;
    status: SyncStatus;
    changes: PendingChange[];
}

export function loadDevices(): DevicesPage {
    const files = new DeviceFiles();
    return { overview: listDevices(files), status: syncStatus(files), changes: pendingChanges(files) };
}

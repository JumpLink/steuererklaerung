import { DeviceFiles } from '../devices/files.ts';
import { DeviceNode, type DeviceNodeOptions } from '../devices/node.ts';
import { VaultSync, type VaultSyncOptions } from './sync.ts';

export type InstanceOptions = Omit<DeviceNodeOptions, 'services'> & {
    vault?: Pick<VaultSyncOptions, 'sources' | 'backup'>;
};

/**
 * What every running instance is, with a window or without: the device node with the books on it.
 * The app and `steuer serve` both start this and nothing else.
 */
export async function startInstance({ vault, ...options }: InstanceOptions): Promise<DeviceNode> {
    const files = options.files ?? new DeviceFiles();
    const sync: VaultSync = new VaultSync({ ...vault, dir: files.dir, ownId: () => node.deviceId, log: options.log });
    const node: DeviceNode = new DeviceNode({ ...options, files, services: [sync] });
    await node.start();
    return node;
}

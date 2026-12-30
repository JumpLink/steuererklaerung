import { CATALOG } from '../commands/catalog/index.ts';
import { DeviceFiles } from '../devices/files.ts';
import { DeviceNode, type DeviceNodeOptions } from '../devices/node.ts';
import { VaultSync, type VaultSyncOptions } from './sync.ts';

export type InstanceOptions = Omit<DeviceNodeOptions, 'services'> & {
    vault?: Partial<Pick<VaultSyncOptions, 'sources' | 'backup' | 'action' | 'folderMs'>>;
};

/**
 * What every running instance is, with a window or without: the device node with the books on it.
 * The app and `steuer serve` both start this and nothing else.
 */
export async function startInstance({ vault, ...options }: InstanceOptions): Promise<DeviceNode> {
    const files = options.files ?? new DeviceFiles();
    const sync = new VaultSync({
        action: (name) => CATALOG[name],
        ...vault,
        dir: files.dir,
        identity: () => files.identity(),
        revoked: (id) => files.read().get(id)?.revokedAt !== undefined,
        nameOf: (id) => files.read().get(id)?.name,
        log: options.log,
    });
    const node = new DeviceNode({ ...options, files, services: [sync] });
    await node.start();
    return node;
}

/** The device node belongs to the program on the server, not to a page that shows it. */

export type { DeviceService } from './device-service.ts';

export const startDeviceService = () => null;
export const askForPairingCode = (): never => {
    throw new Error('A browser pairs no devices.');
};

/** What the window shows of the data others reported to the tax administration. */

import { getEricStatus } from '../actions/elster/eric-status.ts';
import { listPrefilledData, type PrefilledData } from '../actions/prefilled-data.ts';
import { type EstJahr, estJahr, resolveEntityEst } from '../config/index.ts';
import { sendingDevice, type SendingDevice } from './absenden.ts';
import { senderSettings } from './tax-office-messages.ts';

export interface PrefilledDataView {
    data: PrefilledData;
    /** The income tax data of the year as entered. */
    entered: EstJahr | null;
    /** The main device, when this one holds a copy: it asks ELSTER. */
    device: SendingDevice | null;
    /** There is an ERiC where ELSTER is asked from. */
    ericAvailable: boolean;
    keystorePath?: string;
}

export async function loadPrefilledData(entityId: string, year: number): Promise<PrefilledDataView> {
    const est = resolveEntityEst(entityId);
    const shown = { data: listPrefilledData(entityId, year), entered: (est && estJahr(est, year)) ?? null };
    const device = await sendingDevice(entityId);
    if (device) return { ...shown, device, ericAvailable: device.eric?.available === true };
    const { ericHome, keystorePath } = senderSettings(entityId);
    return { ...shown, device, ericAvailable: (await getEricStatus(ericHome)).available, keystorePath };
}

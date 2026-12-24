/**
 * "Sind die Anbindungen erreichbar?" — the one probe, and its result as data: somebody whose Paperless
 * URL shows nothing needs to know WHICH back-end is unhappy and what it said.
 */

import type { ApiCheckResult } from '@steuererklaerung/shared';
import { checkFinTS, checkInwx, checkPaperless, checkQonto } from '../clients/index.ts';

export type { ApiCheckResult };

export interface ApiCheckReport {
    /** One entry per back-end, in a stable order so a UI can render a fixed list. */
    services: ApiCheckResult[];
    /** True when every probe succeeded. */
    ok: boolean;
}

/**
 * Probe every configured back-end.
 *
 * Runs them concurrently: they are independent, and a slow or hanging one must not delay the
 * verdict on the others — the whole point is to say which of them is the problem. Each client's
 * own timeout bounds it, so this cannot hang overall.
 */
export async function checkApiConnections(): Promise<ApiCheckReport> {
    const services = await Promise.all([checkQonto(), checkPaperless(), checkInwx(), checkFinTS()]);
    return { services, ok: services.every((r) => r.ok) };
}

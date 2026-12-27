/** The scanners in the network of this computer. */

import { findScanners, scannerUrl, scanPages, type FoundScanner } from '../../../core/clients/escl/index.ts';
import { getLogger } from '../../../core/lib/logger.ts';

export { scannerUrl, scanPages, type FoundScanner };

const log = getLogger('scanner');

/**
 * The scanners that answered; none when the search failed. `STEUER_APP_SCANNER=<address>` (dev/testing hook): this
 * scanner answers, and nothing is asked in the network.
 */
export async function searchScanners(): Promise<FoundScanner[]> {
    const test = scannerUrl(process.env.STEUER_APP_SCANNER ?? '');
    if (test) return [{ name: 'Test', url: test }];
    try {
        return await findScanners();
    } catch (err) {
        log.warn(`the search for scanners failed: ${err instanceof Error ? err.message : err}`);
        return [];
    }
}

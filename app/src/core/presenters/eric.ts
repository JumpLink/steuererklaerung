/** ERiC on this computer, and what an entity has stored for sending: the accounts page shows both on one card. */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
    applyEricHome,
    getEricStatus,
    invalidateEricStatus,
    probeEricStatus,
    type EricStatus,
} from '../actions/elster/eric-status.ts';
import {
    PRIVACY_NOTICE_VERSION,
    backupNoticeText,
    isPrivacyAcknowledged,
    logFileNoticeText,
    privacyNoticeText,
} from '../actions/elster/privacy-ack.ts';
import { resolveEntityElster } from '../config/index.ts';
import { herstellerIdSource } from '../elster/eds-envelope.ts';
import { fmt } from '../lib/i18n.ts';
import { displayPath } from '../paths.ts';

/** The status with paths as a person reads them, and the stored fields as they are in the manifest now. */
export interface EricCard extends EricStatus {
    configuredHome?: string;
    /** Where the certificate lies: a place, not a secret. */
    keystorePath?: string;
    herstellerId?: string;
    datenlieferant?: string;
    /** This build carries a Hersteller-ID of its own. Only the fact: the number is never handed out. */
    herstellerIdBundled: boolean;
}

/**
 * `files` only looks at the files, which is quick; `library` loads ERiC and asks for its version; `again`
 * does that without what is remembered from the last time.
 */
export async function loadEricCard(entityId: string | null, look: 'files' | 'library' | 'again'): Promise<EricCard> {
    const elster = entityId === null ? undefined : resolveEntityElster(entityId);
    // Also when unset: a reset (or another entity) must drop the previous entity's folder.
    applyEricHome({ eric_home: elster?.eric_home });
    if (look === 'again') invalidateEricStatus();
    const status = look === 'files' ? await probeEricStatus() : await getEricStatus();
    return {
        ...status,
        ericHome: displayPath(status.ericHome),
        libPath: displayPath(status.libPath),
        logPath: displayPath(status.logPath),
        configuredHome: elster?.eric_home,
        keystorePath: elster?.keystore_path,
        herstellerId: elster?.hersteller_id,
        datenlieferant: elster?.datenlieferant,
        herstellerIdBundled: herstellerIdSource(undefined) === 'bundled',
    };
}

/** What a person has to read before the first submission (ERiC licence, §§ 5 and 15). */
export interface PrivacyNotice {
    version: number;
    text: string;
    logs: string;
    backup: string;
    /** The full letter, when it came with ERiC. */
    letterPath: string | null;
}

/** The notice, or null once this version of it was confirmed on this computer. */
export async function loadPrivacyNotice(): Promise<PrivacyNotice | null> {
    if (isPrivacyAcknowledged()) return null;
    const { ericHome, logPath } = await getEricStatus();
    const letter = join(ericHome, 'lizenz.pdf');
    return {
        version: PRIVACY_NOTICE_VERSION,
        text: privacyNoticeText(),
        logs: fmt(logFileNoticeText(), { path: displayPath(logPath) }),
        backup: backupNoticeText(),
        letterPath: existsSync(letter) ? letter : null,
    };
}

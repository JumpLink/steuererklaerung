/**
 * Absenden (ELSTER submission) data for the native app — the thin seam the Steuererklärung view calls
 * instead of the core submission actions directly. It maps the app's {@link AppEntity} to the core's
 * entity-id string and passes through to the already-tested, committed core primitives
 * ({@link buildSubmissionOverview} / {@link createFilingSnapshot} / {@link signOffFiling} /
 * {@link submitFiling}). NO business logic lives here: the whole submission state — snapshot status,
 * sign-off validity, the gate + its blockers, test/live readiness, ERiC availability — is derived in
 * core so the app, web and CLI render the exact same picture. The view stays about widgets.
 */

import {
    buildSubmissionOverview,
    snapshotFormsFromPlan,
    ustvaTargetsForYear,
} from '../../../core/actions/elster/submission-overview.ts';
import { buildUstvaPortalXml } from '../../../core/actions/elster/portal-xml.ts';
import { CATALOG } from '../../../core/commands/catalog/index.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { syncStatus } from '../../../core/vault/manage.ts';
import { askMainDevice } from '../../../core/vault/send.ts';
import type { AppEntity } from '../entities.ts';
import type { SubmissionTarget } from '../../../core/actions/elster/submission-overview.ts';
import type { FilingFormType, FilingSnapshot } from '../../../core/actions/elster/snapshots.ts';
import type { SignOffResult } from '../../../core/actions/elster/signoffs.ts';
import type { SubmitFilingResult, SnapshotValidationResult } from '../../../core/actions/elster/submit.ts';

export { snapshotFormsFromPlan, ustvaTargetsForYear };

// ELSTER credentials seam (shared with the Konten ERiC card): the configured certificate path plus
// the keyring-backed PIN helpers. The test send pre-fills from these and, on opt-in, persists the PIN.
export { loadKeystorePath, keyringAvailable, lookupElsterPin, storeElsterPin, clearElsterPin } from './eric.ts';
export type {
    SubmissionOverview,
    FormSubmissionState,
    AnnualPlanForm,
    SubmissionTarget,
} from '../../../core/actions/elster/submission-overview.ts';
export type { FilingFormType, FilingSnapshot } from '../../../core/actions/elster/snapshots.ts';
export type { SignOffResult } from '../../../core/actions/elster/signoffs.ts';
export type { SubmitFilingResult, SnapshotValidationResult } from '../../../core/actions/elster/submit.ts';

/**
 * The whole-entity submission overview for a year over the given targets — the annual forms of the
 * plan plus, for a business entity, one row per USt-VA period. One ERiC availability probe +
 * per-target store reads; read-only, mutates nothing.
 */
export function loadSubmissionOverview(entity: AppEntity, year: number, targets: readonly SubmissionTarget[]) {
    return buildSubmissionOverview(entity.id, year, targets);
}

/** The page waits for this answer, so it does not wait long. */
const ERIC_ANSWER_MS = 8_000;

/** The main device, which checks and sends the returns when this device holds a copy of the books. */
export interface SendingDevice {
    name: string;
    /** The ERiC there. Null while the main device cannot be asked. */
    eric: { available: boolean; label: string } | null;
}

/** Who sends the returns, when it is not this device. */
export async function sendingDevice(entity: AppEntity): Promise<SendingDevice | null> {
    const { role, mainDevice, progress } = syncStatus();
    if (role === 'main') return null;
    // Behind a server its name is not known here, only its id.
    const name = mainDevice && mainDevice.name !== mainDevice.id ? mainDevice.name : '';
    if (!progress?.source) return { name, eric: null };
    try {
        const eric = await askMainDevice(CATALOG.read_eric_status, { entityId: entity.id }, 'desktop', {
            waitMs: ERIC_ANSWER_MS,
        });
        return { name, eric: eric as SendingDevice['eric'] };
    } catch (err) {
        console.error(`[app] ERiC on the main device: ${err instanceof Error ? err.message : String(err)}`);
        return { name, eric: null };
    }
}

/** Capture an IMMUTABLE snapshot of one form (a safe, local-only write — nothing is transmitted). */
export function captureSnapshot(
    entity: AppEntity,
    year: number,
    form: FilingFormType,
    period?: string,
): Promise<FilingSnapshot> {
    // The period is passed as a LABEL and turned back into a quarter/month here, because that is
    // what the row carries: the view knows "2025-Q3", not "quarter 3 of the config's rhythm".
    const parts = periodParts(period);
    return runAction(
        'create_filing_snapshot',
        { entityId: entity.id, year, formType: form, ...parts },
        { origin: 'desktop' },
    ) as Promise<FilingSnapshot>;
}

/** `2025-Q3` → `{quarter: 3}`, `2025-07` → `{month: 7}`, nothing → the config's own period. */
function periodParts(period?: string): { quarter?: number; month?: number } {
    if (!period) return {};
    const quarter = /^\d{4}-Q([1-4])$/.exec(period);
    if (quarter) return { quarter: Number(quarter[1]) };
    const month = /^\d{4}-(\d{2})$/.exec(period);
    if (month) return { month: Number(month[1]) };
    return {};
}

/**
 * Validate the latest snapshot of a form locally against ERiC and, on success, promote it
 * `draft → validated`. Nothing is transmitted — this is the test-first gate a real (non-Testmerker)
 * artifact needs before a live send.
 */
export function validateSnapshot(
    entity: AppEntity,
    year: number,
    form: FilingFormType,
    period?: string,
): Promise<SnapshotValidationResult> {
    return runAction(
        'validate_filing_snapshot',
        { entityId: entity.id, year, formType: form, period },
        { origin: 'desktop' },
    ) as Promise<SnapshotValidationResult>;
}

/**
 * Record the human RELEASE (sign-off) of the latest snapshot for a form. Throws if there is no
 * snapshot or it is stale (core guard). Returns the sign-off + the machine cross-check verdict
 * captured at release time.
 */
export function releaseSignoff(
    entity: AppEntity,
    year: number,
    form: FilingFormType,
    opts: { note?: string; signedBy?: string; period?: string } = {},
): Promise<SignOffResult> {
    return runAction(
        'sign_off_filing',
        {
            entityId: entity.id,
            year,
            formType: form,
            period: opts.period,
            note: opts.note,
            signedBy: opts.signedBy,
        },
        { origin: 'desktop' },
    ) as Promise<SignOffResult>;
}

/**
 * Send a TEST transmission (Testmerker — discarded at the ELSTER clearing house) via ERiC. Hard-wired
 * to `mode: 'test'`: a live send is a separate, careful step and is intentionally NOT reachable from
 * here. The PIN is passed for this one call and never persisted (core mandate).
 */
export function sendTest(
    entity: AppEntity,
    year: number,
    form: FilingFormType,
    creds: { keystorePath?: string; pin: string },
    period?: string,
    snapshotId?: string,
): Promise<SubmitFilingResult> {
    return runAction(
        'submit_filing',
        {
            entityId: entity.id,
            year,
            formType: form,
            period,
            mode: 'test',
            snapshotId,
            keystorePath: creds.keystorePath,
            pin: creds.pin,
        },
        { origin: 'desktop' },
    ) as Promise<SubmitFilingResult>;
}

/**
 * Send a LIVE (verbindlich) transmission via ERiC — the real filing. This is the one irreversible step:
 * it passes `allowLive: true` (the GUI's confirmation dialog IS that opt-in) and records who submitted.
 * The PIN is used for this single call and never persisted here (the caller persists to the keyring only
 * on success). Core still enforces the full release gate (valid sign-off + validated/test-first snapshot
 * + Echt-Artefakt + no double-live) and refuses otherwise — nothing is transmitted on a blocked send.
 */
export function sendLive(
    entity: AppEntity,
    year: number,
    form: FilingFormType,
    creds: { keystorePath?: string; pin: string },
    period?: string,
    snapshotId?: string,
): Promise<SubmitFilingResult> {
    return runAction(
        'submit_filing',
        {
            entityId: entity.id,
            year,
            formType: form,
            period,
            mode: 'live',
            snapshotId,
            allowLive: true,
            keystorePath: creds.keystorePath,
            pin: creds.pin,
            // Who filed it, for the audit trail — the entity's configured Datenlieferant.
            submittedBy: entity.elster?.datenlieferant ?? entity.name,
        },
        { origin: 'desktop' },
    ) as Promise<SubmitFilingResult>;
}

export type { PortalXmlFile } from '../../../core/actions/elster/portal-xml.ts';

/** The USt-VA XML to upload in Mein ELSTER — the way out when ERiC is not available. */
export function ustvaPortalXml(entity: AppEntity, year: number, period?: string) {
    return buildUstvaPortalXml(entity.id, year, period);
}

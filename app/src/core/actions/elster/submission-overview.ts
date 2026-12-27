/**
 * Submission overview — the all-forms-at-once view of "where is each return in the Absenden flow?"
 * for one entity + year. A thin core-first aggregator over the already-tested per-form primitives
 * (snapshot / sign-off gate / submit readiness / ERiC availability) so every front-end (native app,
 * web, CLI) renders the SAME submission state instead of each re-deriving it.
 *
 * Read-only: it gathers state, mutates nothing. The actions themselves (createFilingSnapshot /
 * signOffFiling / submitFiling) stay in their own modules.
 */

import {
    isSnapshotStale,
    latestFilingSnapshot,
    resolveEntityScope,
    type FilingFormType,
    type FilingSnapshot,
} from './snapshots.ts';
import { evaluateSubmissionGate, getSignoffStatus, type SubmissionGate } from './signoffs.ts';
import { datenartVersionFor, evaluateSubmitReadiness } from './submit.ts';
import { getEricStatus } from './eric-status.ts';
import type { SubmissionTarget } from '../../elster/submission-targets.ts';
import { missingPluginWarning, type EricWarning } from './eric-warnings.ts';

/** Human label per snapshot-able form. */
const FORM_TITLE: Record<FilingFormType, string> = {
    ustva: 'Umsatzsteuer-Voranmeldung',
    euer: 'Anlage EÜR',
    uste: 'Umsatzsteuererklärung',
    gewst: 'Gewerbesteuererklärung',
    feststellung: 'Feststellungserklärung',
    est: 'Einkommensteuererklärung',
};

/** `2025-Q1` → `Q1`, `2025-03` → `03/2025`. The year is already the view's scope. */
function periodSuffix(period: string): string {
    const quarter = /^\d{4}-Q([1-4])$/.exec(period);
    if (quarter) return `Q${quarter[1]}`;
    const month = /^(\d{4})-(\d{2})$/.exec(period);
    if (month) return `${month[2]}/${month[1]}`;
    return period;
}

/** The submission state of one form. */
export interface FormSubmissionState {
    form: FilingFormType;
    /** The period this row is for, when the form is periodic. */
    period?: string;
    title: string;
    /** The latest snapshot for this form, or null when none has been captured. */
    snapshot: FilingSnapshot | null;
    /** The snapshot drifted since capture (data changed). */
    stale: boolean;
    /** A valid, non-revoked, non-drifted sign-off exists. */
    signoffValid: boolean;
    /** German explanation of the sign-off state. */
    signoffReason?: string;
    /** The submission gate (unlocked ⟺ valid sign-off + clean cross-checks). */
    gate: SubmissionGate;
    /** The snapshot carries a `<Testmerker>` (⇒ only a test transmission is possible). */
    isTestArtifact: boolean;
    /** A test transmission is ready (structural guards only). */
    testReady: boolean;
    testBlockers: string[];
    /** A live filing is ready (full release gate + test-first + no double-live + allowLive). */
    liveReady: boolean;
    liveBlockers: string[];
    /** Non-blocking doubts about the installed ERiC for sending this form and year: the runtime's own
     *  (too old) plus a missing check plugin. */
    ericWarnings: EricWarning[];
}

/** The whole-entity submission picture for a year. */
export interface SubmissionOverview {
    entityId: string;
    year: number;
    /** ERiC installed AND its binding loadable (required before any real send). */
    ericAvailable: boolean;
    /** The version `libericapi` reports (see EricStatus.version). */
    ericVersion: string | null;
    /** The ERiC release that library belongs to, when known. */
    ericRelease: string | null;
    /** The runtime in use is the one shipped with the app (the fix for a warning is then an app update). */
    ericBundled: boolean;
    /** Doubts about the runtime itself (older than the bundled one); never block. */
    ericWarnings: EricWarning[];
    forms: FormSubmissionState[];
}

/**
 * Build the {@link SubmissionOverview} for an entity + year over the given snapshot-able forms
 * (typically {@link snapshotFormsFromPlan} of the tax-return plan). One ERiC availability probe +
 * per-form store reads; contacts no network for the forms themselves.
 */
export async function buildSubmissionOverview(
    entity: string,
    year: number,
    targets: readonly SubmissionTarget[],
): Promise<SubmissionOverview> {
    const scope = resolveEntityScope(entity);
    const eric = await getEricStatus(scope.elster?.eric_home);

    const states: FormSubmissionState[] = targets.map(({ form, period }) => {
        const snapshot = latestFilingSnapshot(entity, year, form, period);
        const signoff = getSignoffStatus({ entity, year, formType: form, period });
        const gate = evaluateSubmissionGate({ entity, year, formType: form, period });
        const test = evaluateSubmitReadiness({
            entity,
            year,
            formType: form,
            period,
            mode: 'test',
            deferPrivacyNotice: true,
        });
        const live = evaluateSubmitReadiness({
            entity,
            year,
            formType: form,
            period,
            mode: 'live',
            allowLive: true,
            deferPrivacyNotice: true,
        });
        return {
            form,
            period,
            // The period is part of the NAME here, not a detail below it: four USt-VA rows whose
            // titles all read "Umsatzsteuer-Voranmeldung" are four rows nobody can act on.
            title: period ? `${FORM_TITLE[form]} ${periodSuffix(period)}` : FORM_TITLE[form],
            snapshot,
            stale: snapshot ? isSnapshotStale(snapshot) : false,
            signoffValid: signoff.valid,
            signoffReason: signoff.reason ?? undefined,
            gate,
            isTestArtifact: test.isTestArtifact,
            testReady: test.ready,
            testBlockers: test.blockers,
            liveReady: live.ready,
            liveBlockers: live.blockers,
            ericWarnings: eric.available
                ? [
                      ...eric.warnings,
                      missingPluginWarning(datenartVersionFor(form, year, snapshot?.xml ?? ''), eric.plugins),
                  ].filter((w): w is EricWarning => w !== null)
                : [],
        };
    });

    return {
        entityId: entity,
        year,
        ericAvailable: eric.available,
        ericVersion: eric.version,
        ericRelease: eric.release,
        ericBundled: eric.bundled,
        ericWarnings: eric.warnings,
        forms: states,
    };
}

/**
 * The doubts about the installed ERiC that apply to sending ONE form — the runtime older than the
 * bundled one, no check plugin for the form's datenartVersion. The same hints the desktop send
 * dialog shows; for frontends that send without building the whole overview (the CLI).
 */
export async function ericWarningsForSend(
    entity: string,
    year: number,
    form: FilingFormType,
    period?: string,
): Promise<EricWarning[]> {
    const eric = await getEricStatus(resolveEntityScope(entity).elster?.eric_home);
    if (!eric.available) return [];
    const snapshot = latestFilingSnapshot(entity, year, form, period);
    return [
        ...eric.warnings,
        missingPluginWarning(datenartVersionFor(form, year, snapshot?.xml ?? ''), eric.plugins),
    ].filter((w): w is EricWarning => w !== null);
}

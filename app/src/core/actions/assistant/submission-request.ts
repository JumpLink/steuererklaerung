/**
 * `request_submission` and its completion (ADR 0008). The assistant may TRIGGER a transmission to
 * ELSTER but never performs it: it queues a request whose summary the person reads, and the app's
 * own dialog asks the keystore PIN, signs the return off and sends.
 * The PIN exists only in that one call — never in the queue, the MCP child, a log or the agent.
 */

import {
    latestFilingSnapshot,
    resolveEntityScope,
    type FilingFormType,
    type FilingSnapshotFigures,
} from '../elster/snapshots.ts';
import { signOffFiling } from '../elster/signoffs.ts';
import { buildSubmissionOverview, type SubmissionOverview } from '../elster/submission-overview.ts';
import type { SubmissionTarget } from '../../elster/submission-targets.ts';
import { submitFiling, validateFilingSnapshot, type SubmitFilingResult, type SubmitMode } from '../elster/submit.ts';
import { ericWarningText } from '../elster/eric-warnings.ts';
import {
    claimApprovalRequest,
    completeApprovalRequest,
    getApprovalRequest,
    requestApproval,
    type ApprovalStoreOptions,
} from './approvals.ts';
import type { ApprovalRecord } from '@steuererklaerung/store';

export interface SubmissionRequestInput {
    entity: string;
    year: number;
    form: FilingFormType;
    period?: string;
    mode: SubmitMode;
}

/** What the approval dialog shows. Plain data, no PIN, no XML. */
export interface SubmissionDetails {
    entity: string;
    year: number;
    form: FilingFormType;
    period: string | null;
    mode: SubmitMode;
    title: string;
    snapshotId: string;
    /** The snapshot carries a Testmerker, so ELSTER discards the transmission. */
    testArtifact: boolean;
    ericVersion: string | null;
    ericWarnings: string[];
    headline: Record<string, number>;
    euer: FilingSnapshotFigures['euer'] | null;
}

export interface SubmissionRequestDeps {
    overview?: (entity: string, year: number, targets: SubmissionTarget[]) => Promise<SubmissionOverview>;
    validate?: typeof validateFilingSnapshot;
    store?: ApprovalStoreOptions;
}

export type SubmissionRequestOutcome = { ok: true; record: ApprovalRecord } | { ok: false; blockers: string[] };

/**
 * Check that the return can be sent, and only then queue it. Refuses with the blockers otherwise, so
 * the person is never asked to approve something that would fail at the first guard.
 */
export async function requestSubmission(
    input: SubmissionRequestInput,
    session: string,
    deps: SubmissionRequestDeps = {},
): Promise<SubmissionRequestOutcome> {
    const overviewOf = deps.overview ?? buildSubmissionOverview;
    const targets: SubmissionTarget[] = [{ form: input.form, period: input.period }];
    let overview = await overviewOf(input.entity, input.year, targets);
    let state = overview.forms[0];

    // A real (non-Testmerker) return needs a local validation before a live send. That is the one
    // step the ladder asks for that transmits nothing, so it is done here instead of bouncing back.
    if (input.mode === 'live' && state?.snapshot?.status === 'draft' && overview.ericAvailable) {
        try {
            await (deps.validate ?? validateFilingSnapshot)({
                entity: input.entity,
                year: input.year,
                formType: input.form,
                period: input.period,
            });
        } catch {
            // The blockers below say what is still missing.
        }
        overview = await overviewOf(input.entity, input.year, targets);
        state = overview.forms[0];
    }

    if (!state) return { ok: false, blockers: ['There is no submission state for this form.'] };
    const blockers = [...(input.mode === 'live' ? state.liveBlockers : state.testBlockers)];
    if (!overview.ericAvailable) blockers.unshift('ERiC is not installed or cannot be loaded, so nothing can be sent.');
    if (!state.snapshot && blockers.length === 0) blockers.push('There is no filing snapshot.');
    if (blockers.length > 0 || !state.snapshot) return { ok: false, blockers };

    const figures = (state.snapshot.figures ?? {}) as Partial<FilingSnapshotFigures>;
    const details: SubmissionDetails = {
        entity: input.entity,
        year: input.year,
        form: input.form,
        period: input.period ?? state.snapshot.period ?? null,
        mode: input.mode,
        title: state.title,
        snapshotId: state.snapshot.id,
        testArtifact: state.isTestArtifact,
        ericVersion: overview.ericVersion,
        ericWarnings: state.ericWarnings.map(ericWarningText),
        headline: figures.headline ?? {},
        euer: figures.euer ?? null,
    };
    const record = requestApproval(
        {
            session,
            kind: 'submission',
            tool: 'request_submission',
            args: {
                entity: input.entity,
                year: input.year,
                form: input.form,
                period: input.period ?? null,
                mode: input.mode,
            },
            summary: `${input.mode === 'live' ? 'Submit' : 'Test-submit'} ${state.title} ${input.year} (${input.entity}) to ELSTER.`,
            details,
        },
        deps.store,
    );
    return { ok: true, record };
}

export interface SubmissionCompletionDeps {
    submit?: typeof submitFiling;
    signOff?: typeof signOffFiling;
    latestSnapshotId?: (d: SubmissionDetails) => string | null;
    store?: ApprovalStoreOptions;
}

/**
 * Carry out an approved submission: claim the request (once, ever), make sure the data is still the
 * snapshot the person read, sign the return off for a live send and send it. The outcome is stored
 * as the request's result, which is what `assistant_await_approval` hands back to the agent.
 */
export async function completeSubmissionApproval(
    id: string,
    creds: { keystorePath: string; pin: string },
    deps: SubmissionCompletionDeps = {},
): Promise<SubmitFilingResult | { ok: false; message: string }> {
    const record = getApprovalRequest(id, deps.store);
    if (!record || record.kind !== 'submission') return { ok: false, message: 'This is not a submission request.' };
    if (record.status !== 'pending') return { ok: false, message: `The request is already ${record.status}.` };
    const d = record.details as SubmissionDetails;
    if (!claimApprovalRequest(id, 'pending', deps.store)) {
        return { ok: false, message: 'The request was decided in the meantime.' };
    }
    try {
        const latest = (
            deps.latestSnapshotId ??
            ((x: SubmissionDetails) =>
                latestFilingSnapshot(x.entity, x.year, x.form, x.period ?? undefined)?.id ?? null)
        )(d);
        if (latest !== d.snapshotId) {
            const outcome = {
                ok: false as const,
                message:
                    'The data changed after the request was made. Nothing was sent; ask the assistant to request it again.',
            };
            completeApprovalRequest(id, 'failed', outcome, deps.store);
            return outcome;
        }
        if (d.mode === 'live') {
            await (deps.signOff ?? signOffFiling)({
                entity: d.entity,
                year: d.year,
                formType: d.form,
                period: d.period,
                snapshotId: d.snapshotId,
                signedBy: 'the person, in the app',
                note: `Approved in the app (request ${id})`,
            });
        }
        const scope = resolveEntityScope(d.entity);
        const result = await (deps.submit ?? submitFiling)({
            entity: d.entity,
            year: d.year,
            formType: d.form,
            period: d.period,
            mode: d.mode,
            allowLive: d.mode === 'live',
            keystorePath: creds.keystorePath,
            pin: creds.pin,
            snapshotId: d.snapshotId,
            submittedBy: scope.elster?.datenlieferant ?? scope.name,
        });
        completeApprovalRequest(id, result.ok ? 'executed' : 'failed', result, deps.store);
        return result;
    } catch (err) {
        const outcome = { ok: false as const, message: err instanceof Error ? err.message : String(err) };
        completeApprovalRequest(id, 'failed', outcome, deps.store);
        return outcome;
    }
}

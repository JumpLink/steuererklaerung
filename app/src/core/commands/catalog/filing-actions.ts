/**
 * The catalog actions of the filing group that were hand-written MCP tools (issue #304, step 2c,
 * PR 7): the snapshot list, the sign-off status and its revocation, the submission readiness, the
 * web-form filing record, the zvE read and the request to submit.
 *
 * Each action calls the SAME core function the CLI calls. The tool is generated from the action,
 * so a tool cannot drift away from what the action does — and the guards a tool had (the tax
 * capability, the effects, the idempotence) are fields of the action now.
 *
 * Nothing here transmits to ELSTER or signs a return: the submission and the sign-off stay
 * person-only (`submit_filing`, `sign_off_filing`), and `request_submission` queues a request the
 * person confirms in the app.
 *
 * The snapshot's XML body is left out of every answer here (it is large, and the fingerprint and
 * the figures are the summary) — the answers the old tools gave.
 */

import { z } from 'zod';

import { assistantSessionId } from '../../actions/assistant/change-log.ts';
import { requestSubmission } from '../../actions/assistant/submission-request.ts';
import { monthSchema, quarterSchema } from './report-scope.ts';
import { createSnapshotInput, filingFormSchema, PERIOD_HELP } from './schemas.ts';
import { defineCatalogAction, notOkRejection } from './group.ts';
import { isSnapshotStale, listFilingSnapshots } from '../../actions/elster/snapshots.ts';
import {
    evaluateSubmissionGate,
    getSignoffStatus,
    listFilingSignoffs,
    revokeFilingSignoff,
} from '../../actions/elster/signoffs.ts';
import { evaluateSubmitReadiness, validateFilingSnapshot } from '../../actions/elster/submit.ts';
import { recordWebFiling } from '../../actions/elster/web-filing.ts';
import { getZvE, listZvE } from '../../actions/zve.ts';

const entityId = createSnapshotInput.shape.entityId;
const year = createSnapshotInput.shape.year;
const formType = filingFormSchema;

/** A snapshot without its (large) XML body. */
function withoutXml<T extends { xml?: unknown }>(snapshot: T | null | undefined): Omit<T, 'xml'> | null {
    if (!snapshot) return null;
    const { xml: _xml, ...rest } = snapshot;
    return rest;
}

const periodField = z.string().optional().describe(PERIOD_HELP);

/** The actions of this module, in the order the catalog registers them. */
export function listFilingActions() {
    return Object.values(FILING_ACTIONS);
}

const FILING_ACTIONS = {
    list_filing_snapshots: defineCatalogAction({
        group: 'filing',
        name: 'list_filing_snapshots',
        description:
            'List the IMMUTABLE filing snapshots of an entity and a year, newest first, optionally narrowed to one form. Each snapshot froze, at capture time, the generated ELSTER XML, the headline figures, the input fingerprint, a timestamp and a status (draft, validated, submitted, superseded). Each row also carries a live `stale` flag: true means the data drifted since the capture and the return must be captured again before it is submitted. The XML body is omitted from the listing. Read-only.',
        schemaVersion: 2,
        input: z.object({
            entityId,
            year,
            formType: formType.optional().describe('Only this return.'),
        }),
        effects: 'read',
        network: false,
        requiresCapability: 'taxFiling',
        run: (input) => ({
            snapshots: listFilingSnapshots(input.entityId, input.year, input.formType).map((snapshot) => {
                let stale: boolean | null;
                try {
                    stale = isSnapshotStale(snapshot);
                } catch {
                    stale = null;
                }
                return { ...withoutXml(snapshot), stale };
            }),
        }),
    }),

    read_signoff_status: defineCatalogAction({
        group: 'filing',
        name: 'read_signoff_status',
        description:
            'Read the fingerprint-bound sign-off status and the submission gate of an entity, a year and a return. Returns the latest snapshot (XML body omitted), the latest sign-off, `valid` (a non-revoked sign-off bound to the latest snapshot with no data drift since), `stale` (the snapshot drifted), a German `reason`, and `gate`: `{ unlocked, blockers[] }` — the submission is unlocked ONLY when a valid, non-stale sign-off exists and the cross-checks were clean. A later data edit re-locks the gate. `history` lists every sign-off of the return, newest first, the revoked ones too. Read-only over the local store.',
        schemaVersion: 3,
        input: z.object({ entityId, year, formType, period: periodField }),
        effects: 'read',
        network: false,
        requiresCapability: 'taxFiling',
        run: (input) => {
            const scope = {
                entity: input.entityId,
                year: input.year,
                formType: input.formType,
                period: input.period,
            };
            const status = getSignoffStatus(scope);
            const history = listFilingSignoffs(input.entityId, input.year, input.formType);
            return {
                ...status,
                snapshot: withoutXml(status.snapshot),
                gate: evaluateSubmissionGate(scope),
                history: input.period ? history.filter((h) => h.period === input.period) : history,
            };
        },
    }),

    revoke_signoff: defineCatalogAction({
        group: 'filing',
        name: 'revoke_signoff',
        description:
            'Withdraw a recorded filing sign-off by its id: a soft, auditable revocation (the substantive fields stay frozen; a new release is a fresh sign-off). Verifies that the sign-off belongs to the entity. Re-locks the submission gate. Returns the id and the revoked sign-off.',
        schemaVersion: 2,
        input: z.object({
            entityId: entityId.describe('The entity the sign-off belongs to, by its id in the manifest.'),
            id: z.string().min(1).describe('The sign-off id (signoff_…).'),
        }),
        effects: 'local',
        idempotent: true,
        requiresCapability: 'taxFiling',
        run: (input) => ({ id: input.id, revoked: revokeFilingSignoff(input.entityId, input.id) }),
    }),

    check_submit_readiness: defineCatalogAction({
        group: 'filing',
        name: 'check_submit_readiness',
        description:
            'Preview the submission readiness of an entity, a year and a return WITHOUT contacting ERiC or the network. Resolves the snapshot (the given one, else the latest) and returns `ready`, German `blockers[]`, `isTestArtifact` (the snapshot carries a Testmerker, so it is a test transmission) and the ERiC `datenartVersion`. `mode` defaults to "test" (only the structural guards); "live" also reports the release-gate blockers and the test-first and double-live guards. Read-only; sends nothing.',
        schemaVersion: 2,
        input: z.object({
            entityId,
            year,
            formType,
            mode: z.enum(['test', 'live']).optional().describe('The send mode to evaluate. Default: test.'),
            period: periodField,
            snapshotId: z.string().optional().describe('The snapshot to check. Default: the latest of that return.'),
            isCorrection: z
                .boolean()
                .optional()
                .describe('Check a send that corrects a return that was filed already.'),
        }),
        effects: 'read',
        network: false,
        requiresCapability: 'electronicFiling',
        run: (input) => {
            const readiness = evaluateSubmitReadiness({
                entity: input.entityId,
                year: input.year,
                formType: input.formType,
                period: input.period,
                mode: input.mode ?? 'test',
                snapshotId: input.snapshotId,
                allowLive: input.mode === 'live',
                isCorrection: input.isCorrection,
            });
            return { ...readiness, snapshot: withoutXml(readiness.snapshot) };
        },
    }),

    validate_filing_snapshot: defineCatalogAction({
        group: 'filing',
        name: 'validate_filing_snapshot',
        description:
            'Check a captured filing snapshot with the local ERiC library, without a transmission and without a PIN, and mark it `validated` when it passes. A live transmission needs a validated snapshot. Returns `ok`, the status of the snapshot, the message and the hints of ERiC.',
        schemaVersion: 1,
        input: z.object({
            entityId,
            year,
            formType,
            period: periodField,
            snapshotId: z.string().optional().describe('The snapshot to check. Default: the latest of that return.'),
        }),
        effects: 'external',
        onCopy: 'live',
        idempotent: true,
        requiresCapability: 'electronicFiling',
        rejection: notOkRejection,
        run: (input) =>
            validateFilingSnapshot({
                entity: input.entityId,
                year: input.year,
                formType: input.formType,
                period: input.period,
                snapshotId: input.snapshotId,
            }),
    }),

    record_web_filing: defineCatalogAction({
        group: 'filing',
        name: 'record_web_filing',
        description:
            'Record a completed Mein-ELSTER web-form submission (the annual returns are typed in by hand, so the tooling otherwise never learns they were filed). It captures a FRESH snapshot of the current figures, marks it `submitted` with the Transferticket and the date (source web-form, distinct from an ERiC send) and records the filing register row, so list_filings shows the obligation as done. The Transferticket is required and never invented: it comes off the Übertragungsprotokoll. A USt-VA needs its `quarter` or its `month`. `est` records the register row only. The snapshot XML is omitted from the answer.',
        schemaVersion: 3,
        input: z.object({
            entityId,
            year,
            formType,
            quarter: quarterSchema,
            month: monthSchema,
            transferticket: z.string().min(1).describe('The ELSTER Transferticket from the Übertragungsprotokoll.'),
            date: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/)
                .optional()
                .describe('The submission date, YYYY-MM-DD. Default: today.'),
            recordedBy: z.string().optional().describe('Who recorded it (stored in the filing note).'),
            declared: z
                .number()
                .optional()
                .describe('The Anmeldungssoll (declared Zahllast, Kz 83) in EUR, signed — drives Z119.'),
            paid: z.number().optional().describe('The amount actually paid in EUR, signed; may include a surcharge.'),
            surcharge: z
                .number()
                .optional()
                .describe('The Säumniszuschlag or other Nebenleistung (§240 AO) in EUR, signed — not USt.'),
        }),
        effects: 'external',
        onCopy: 'live',
        requiresCapability: 'taxFiling',
        run: async (input) => {
            const result = await recordWebFiling({
                entity: input.entityId,
                year: input.year,
                quarter: input.quarter,
                month: input.month,
                form: input.formType,
                transferticket: input.transferticket,
                date: input.date,
                recordedBy: input.recordedBy,
                declared: input.declared,
                paid: input.paid,
                surcharge: input.surcharge,
            });
            return { ...result, snapshot: withoutXml(result.snapshot) };
        },
    }),

    read_zve: defineCatalogAction({
        group: 'filing',
        name: 'read_zve',
        description:
            'The zu versteuerndes Einkommen (zvE, taxable income, §2 Abs. 5 EStG) of one assessment year — the figure income-dependent programmes (financing, subsidies with an income cap) ask for. Omit `year` to list every recorded year. EVERY result states its provenance in `herkunft`: "bescheid" is read off the Einkommensteuerbescheid and recorded with a reference to the document (`belegId`) and the capture date — binding; "schaetzung" is derived from this app’s own ESt calculation, an ESTIMATE that is never a Bescheid value, and is only returned with `includeEstimate`. Never treat a "schaetzung" as assessed. Returns the amount, the year and the provenance only — no document content, no tax number. One year’s value: the consumer applies the programme rules. Read-only.',
        schemaVersion: 1,
        input: z.object({
            year: z
                .number()
                .int()
                .optional()
                .describe('The assessment year, e.g. 2024. Omit to list all recorded years.'),
            entityId: z.string().min(1).optional().describe('The entity. Default: the privat entity.'),
            includeEstimate: z
                .boolean()
                .optional()
                .describe(
                    'With `year`, and only when no Bescheid value is recorded: fall back to the app’s own ESt estimate, labelled "schaetzung". Default false.',
                ),
        }),
        effects: 'read',
        network: false,
        requiresCapability: 'incomeTax',
        defaultEntityKind: 'privat',
        run: (input) => {
            if (input.year == null) return listZvE({ entityId: input.entityId });
            return getZvE(input.year, {
                entityId: input.entityId,
                fallback: input.includeEstimate ? 'schaetzung' : undefined,
            });
        },
    }),

    /**
     * The agent never transmits. The request checks that the return is ready, then queues ONE
     * confirmation with a summary (#299); the person types the keystore PIN in the app, which
     * signs off and sends. It queues itself, so the generic queue must not wrap it, and it is
     * confirmed at every level, `full` included.
     */
    request_submission: defineCatalogAction({
        group: 'filing',
        name: 'request_submission',
        description:
            'Ask the person to send a finished return to ELSTER. This does NOT send anything: it checks that the return is ready (snapshot, cross-checks, ERiC), refuses with the blockers if not, and otherwise queues a request whose summary the person reads in the app. The person types the keystore PIN themselves and the app signs off and sends. Afterwards call `assistant_await_approval` with the returned id to learn the outcome. Use mode "test" first (ELSTER discards it); "live" is the real transmission.',
        schemaVersion: 2,
        input: z.object({
            entityId,
            formType: formType.describe('Which return.'),
            year,
            period: periodField,
            mode: z.enum(['test', 'live']).default('test').describe('test = Testmerker, live = real'),
        }),
        effects: 'external',
        approval: true,
        approvalReason:
            'It asks the person to send the return to ELSTER. The person confirms in the app and types the PIN.',
        selfQueueing: true,
        neverUnattended: true,
        run: async (input) => {
            const out = await requestSubmission(
                {
                    entity: input.entityId,
                    form: input.formType,
                    year: input.year,
                    period: input.period,
                    mode: input.mode,
                },
                assistantSessionId() ?? 'assistant',
            );
            if (!out.ok) {
                return {
                    status: 'refused',
                    message: 'The return is not ready to be sent. Nothing was queued.',
                    blockers: out.blockers,
                };
            }
            return {
                status: 'approval_pending',
                id: out.record.id,
                message: `Waiting for the person. Call assistant_await_approval with id ${out.record.id}.`,
            };
        },
    }),
};

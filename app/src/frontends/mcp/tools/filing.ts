/**
 * ELSTER filing MCP tools — the filing itself: the snapshot, the sign-off, the submission.
 *
 * These tools used to live in `elster.ts`. They form their own tool group (`filing`), because the
 * filing is a workflow of its own — capture a snapshot, sign it off, submit it — and not part of
 * the tax reports. Splitting them keeps both groups below the size limit and lets a person turn
 * the filing off without losing the reports.
 *
 * The XML generation and the ERiC validation of the catalog actions belong here too: they are the
 * same workflow, and the generated tools carry the group of the domain they serve.
 */

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AppContext } from '../../../core/context.ts';
import { assistantSessionId } from '../../../core/actions/assistant/change-log.ts';
import { requestSubmission } from '../../../core/actions/assistant/submission-request.ts';
import { submitFilingRefusal } from '../../../core/actions/assistant/change-log.ts';
import { createFilingSnapshot, listFilingSnapshots, isSnapshotStale } from '../../../core/actions/elster/snapshots.ts';
import { recordWebFiling, WEB_FILING_FORMS } from '../../../core/actions/elster/web-filing.ts';
import {
    signOffFiling,
    getSignoffStatus,
    evaluateSubmissionGate,
    revokeFilingSignoff,
} from '../../../core/actions/elster/signoffs.ts';
import { submitFiling, evaluateSubmitReadiness } from '../../../core/actions/elster/submit.ts';
import { lockLedgerPeriod } from '../../../core/actions/ledger.ts';
import { getZvE, listZvE } from '../../../core/actions/zve.ts';
import { mcpErrorFrom, mcpSuccess } from '../types.ts';

/**
 * The filing tools: snapshot, sign-off, submission.
 *
 * Registered under the group `filing` (see `MCP_GROUPS` in core/config/schema/app-settings.ts).
 */
export function registerFilingTools(server: McpServer, _ctx: AppContext): void {
    // ── elster_list_snapshots (Filing-Snapshots lesen) ──────────────────
    server.registerTool(
        'elster_list_snapshots',
        {
            title: 'List Filing Snapshots (immutable filing records)',
            description:
                'List the IMMUTABLE filing snapshots for an entity + year (newest first), optionally narrowed to one form (ustva|euer|uste|gewst|feststellung). Each snapshot froze, at capture time, the generated ELSTER XML + headline figures + the input fingerprint + a timestamp + status (draft|validated|submitted|superseded). Each row also carries a live `stale` flag: true ⇒ the scoped data (transactions / adjustments / manual overrides) drifted since capture and the return must be re-snapshotted before submit. The XML body is omitted from this listing (large); read a single snapshot for it. Read-only.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                form: z
                    .enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung'])
                    .optional()
                    .describe('Optional: only this form type'),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async (params) => {
            try {
                const snapshots = listFilingSnapshots(params.entity, params.year, params.form).map((s) => {
                    let stale: boolean | null;
                    try {
                        stale = isSnapshotStale(s);
                    } catch {
                        stale = null;
                    }
                    // Omit the (large) XML body from the listing; the fingerprint + figures are the summary.
                    const { xml: _xml, ...rest } = s;
                    return { ...rest, stale };
                });
                return mcpSuccess({ snapshots });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── create_filing_snapshot (write; gated by mcp.allowWrite) ─────────
    server.registerTool(
        'create_filing_snapshot',
        {
            title: 'Create a Filing Snapshot (immutable)',
            description:
                'Capture an IMMUTABLE snapshot of one tax return for an entity + year: generate the ELSTER XML (via the same per-form EDS builder the validate/submit path uses), freeze the headline figures + the machine cross-check verdict + the input fingerprint + a timestamp, and insert one append-only row. The snapshot is the durable object a submission binds to; a later data edit flips the live fingerprint so the snapshot reads as stale (see elster_list_snapshots `stale`). Does NOT submit anything. form ∈ ustva|euer|uste|gewst|feststellung; USt-VA uses the entity ELSTER-config period with its year overridden to `year`. Writes the local store; gated by mcp.allowWrite.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                form: z.enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung']).describe('Form type to snapshot'),
                quarter: z
                    .number()
                    .optional()
                    .describe('USt-VA only: quarter 1–4. Defaults to the period in the entity ELSTER config.'),
                month: z.number().optional().describe('USt-VA only: month 1–12, instead of a quarter.'),
                berichtigt: z
                    .boolean()
                    .optional()
                    .describe(
                        'USt-VA only: a berichtigte Anmeldung (Kz 10 = 1) for a period already filed. Submit it as a correction (CLI: elster submit --korrektur).',
                    ),
            },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        },
        async (params) => {
            try {
                const snapshot = await createFilingSnapshot(params.entity, params.year, params.form, {
                    quarter: params.quarter,
                    month: params.month,
                    berichtigt: params.berichtigt,
                });
                return mcpSuccess(snapshot);
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── record_web_filing (write; gated by mcp.allowWrite) ──────────────
    server.registerTool(
        'record_web_filing',
        {
            title: 'Record a Web-Form Filing (Mein ELSTER)',
            description:
                "Record a completed Mein-ELSTER WEB-FORM submission (the annual returns are hand-entered — no Hersteller-ID ⇒ no ERiC transmission — so the tooling otherwise never learns they were filed). Does three things: (a) captures a FRESH filing snapshot from the CURRENT computed figures (so the durable record is not stale), (b) marks that snapshot `submitted` with the supplied Transferticket + submission date and source='web-form' (distinguishable from an ERiC send), and (c) records the filing register row so list_filings shows the obligation as done with its Transferticket. The Transferticket is REQUIRED and never fabricated — it comes off the Übertragungsprotokoll. form ∈ ustva|euer|uste|gewst|feststellung|est (est has no XML builder ⇒ register row only, no snapshot). Writes the local store; gated by mcp.allowWrite.",
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                form: z.enum(WEB_FILING_FORMS).describe('Form type (ustva|euer|uste|gewst|feststellung|est)'),
                transferticket: z.string().describe('ELSTER Transferticket from the Übertragungsprotokoll (required)'),
                date: z
                    .string()
                    .regex(/^\d{4}-\d{2}-\d{2}$/)
                    .optional()
                    .describe('Submission date YYYY-MM-DD (defaults to today)'),
                recorded_by: z.string().optional().describe('Who recorded it (stored in the filing note)'),
                declared: z
                    .number()
                    .optional()
                    .describe('Anmeldungssoll (declared Zahllast, Kz 83) in EUR (signed) — drives Z119'),
                paid: z
                    .number()
                    .optional()
                    .describe('Amount actually paid in EUR (signed; may include a Säumniszuschlag)'),
                surcharge: z
                    .number()
                    .optional()
                    .describe('Säumniszuschlag / Nebenleistung (§240 AO) in EUR (signed) — not USt'),
            },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        },
        async (params) => {
            try {
                const result = await recordWebFiling({
                    entity: params.entity,
                    year: params.year,
                    form: params.form,
                    transferticket: params.transferticket,
                    date: params.date,
                    recordedBy: params.recorded_by,
                    declared: params.declared,
                    paid: params.paid,
                    surcharge: params.surcharge,
                });
                // Omit the (large) snapshot XML body — consistent with the other snapshot tools.
                const snapshot = result.snapshot ? (({ xml: _xml, ...rest }) => rest)(result.snapshot) : null;
                return mcpSuccess({ ...result, snapshot });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── elster_signoff_status (Freigabe + Abgabe-Gate lesen) ────────────
    server.registerTool(
        'elster_signoff_status',
        {
            title: 'Filing Sign-off Status + Submission Gate',
            description:
                'Read the fingerprint-bound sign-off status and the submission gate for an entity + year + form (ustva|euer|uste|gewst|feststellung). Returns the latest snapshot (XML body omitted) + the latest sign-off + `valid` (a non-revoked sign-off bound to the latest snapshot with no data drift since) + `stale` (the snapshot drifted) + a German `reason`, PLUS `gate`: `{ unlocked, blockers[] }` — submission is unlocked ONLY when a valid, non-stale sign-off exists AND the cross-checks were clean. A later data edit flips the live fingerprint so a prior sign-off reads as invalid and the gate re-locks. Read-only over the local store.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                form: z
                    .enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung'])
                    .describe('Form type (ustva|euer|uste|gewst|feststellung)'),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async (params) => {
            try {
                const status = getSignoffStatus({ entity: params.entity, year: params.year, formType: params.form });
                const gate = evaluateSubmissionGate({
                    entity: params.entity,
                    year: params.year,
                    formType: params.form,
                });
                // Omit the (large) snapshot XML body — consistent with elster_list_snapshots.
                const snapshot = status.snapshot ? (({ xml: _xml, ...rest }) => rest)(status.snapshot) : null;
                return mcpSuccess({ ...status, snapshot, gate });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── sign_off_filing (write; gated by mcp.allowWrite) ────────────────
    server.registerTool(
        'sign_off_filing',
        {
            title: 'Sign off a Filing (release for submission)',
            description:
                'Record an explicit human RELEASE of a filing snapshot for an entity + year + form (ustva|euer|uste|gewst|feststellung). Resolves the target snapshot (explicit `snapshot_id`, else the latest of that form) and REFUSES (errors) if there is no snapshot or the snapshot is already STALE (drifted) — re-snapshot first, never sign off drifted data. Recomputes the machine cross-checks, records their clean/dirty verdict, and writes an append-only sign-off carrying the snapshot input fingerprint. The sign-off becomes invalid automatically the moment the underlying data drifts. Does NOT submit anything. Returns the sign-off + a cross-check SUMMARY (counts only, no amounts). Writes the local store; gated by mcp.allowWrite.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                form: z.enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung']).describe('Form type to release'),
                period: z
                    .string()
                    .optional()
                    .describe(
                        'USt-VA only: which period, e.g. "2025-Q1". Omit for the annual forms. Without it a periodic form resolves to the NEWEST snapshot of that form — after a later quarter was captured, that is the wrong one.',
                    ),
                snapshot_id: z
                    .string()
                    .optional()
                    .describe('Specific snapshot to release (else the latest of that form)'),
                signed_by: z.string().optional().describe('Who releases it (a human id / model id) → signed_by'),
                note: z.string().optional().describe('Optional note recorded with the release'),
            },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
        },
        async (params) => {
            try {
                const { signoff, crossChecks } = await signOffFiling({
                    entity: params.entity,
                    year: params.year,
                    formType: params.form,
                    period: params.period,
                    snapshotId: params.snapshot_id,
                    signedBy: params.signed_by,
                    note: params.note,
                });
                // Return the verdict SUMMARY only (per-check expected/actual amounts are withheld here).
                return mcpSuccess({ signoff, crossChecks: crossChecks?.summary ?? null });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── revoke_signoff (write; gated by mcp.allowWrite) ─────────────────
    server.registerTool(
        'revoke_signoff',
        {
            title: 'Revoke a Filing Sign-off',
            description:
                'Withdraw a previously recorded filing sign-off by id (a soft, auditable revocation — the substantive fields stay frozen; a re-release is a fresh sign-off). Verifies the sign-off belongs to `entity`. Re-locks the submission gate. Writes the local store; gated by mcp.allowWrite.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id the sign-off belongs to (gbr|jumplink|privat)'),
                id: z.string().describe('Sign-off id (signoff_…)'),
            },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        },
        async (params) => {
            try {
                const revoked = revokeFilingSignoff(params.entity, params.id);
                return mcpSuccess({ id: params.id, revoked });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── elster_submit_readiness (Absenden-Bereitschaft lesen) ───────────
    server.registerTool(
        'elster_submit_readiness',
        {
            title: 'Filing Submission Readiness',
            description:
                'Preview the submission ("Absenden") readiness ladder for an entity + year + form (ustva|euer|uste|gewst|feststellung) WITHOUT contacting ERiC or the network. Resolves the target snapshot (explicit `snapshot_id`, else latest) and returns `ready` + a German `blockers[]`, `isTestArtifact` (the snapshot carries a Testmerker ⇒ a test transmission), and the ERiC `datenartVersion`. `mode` defaults to `test` (permissive: only structural guards); `mode:"live"` additionally reports the release-gate blockers, test-first + double-live guards. Read-only; sends nothing.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                form: z.enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung']).describe('Form type'),
                mode: z.enum(['test', 'live']).optional().describe('Send mode to evaluate (default: test)'),
                period: z
                    .string()
                    .optional()
                    .describe(
                        'USt-VA only: which period, e.g. "2025-Q1". Omit for the annual forms. Without it a periodic form resolves to the NEWEST snapshot of that form — after a later quarter was captured, that is the wrong one.',
                    ),
                snapshot_id: z.string().optional().describe('Specific snapshot (else the latest of that form)'),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async (params) => {
            try {
                const readiness = evaluateSubmitReadiness({
                    entity: params.entity,
                    year: params.year,
                    formType: params.form,
                    period: params.period,
                    mode: params.mode ?? 'test',
                    snapshotId: params.snapshot_id,
                    allowLive: params.mode === 'live',
                });
                const snapshot = readiness.snapshot ? (({ xml: _xml, ...rest }) => rest)(readiness.snapshot) : null;
                return mcpSuccess({ ...readiness, snapshot });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── submit_filing (write, TEST-ONLY; gated by mcp.allowWrite) ────────
    server.registerTool(
        'submit_filing',
        {
            title: 'Submit a Filing to ELSTER (TEST transmissions only)',
            description:
                'Transmit a filing snapshot to ELSTER through ERiC in TEST mode only — the XML must carry a <Testmerker>, so the transmission is DISCARDED at the clearing house. Runs the full readiness ladder first (snapshot exists, not a leftover latch, not stale, Testmerker present, ERiC available) and refuses with blockers otherwise; nothing is sent on refusal. A successful test marks the snapshot `validated`. A LIVE filing is intentionally NOT available via MCP — it must be done via the CLI/native app with explicit human confirmation. Needs a PKCS#12 test keystore + PIN (e.g. the ERiC demo test-softidnr-pse.pfx / 123456). Writes the local store; gated by mcp.allowWrite.',
            inputSchema: {
                entity: z.string().describe('Workspace entity id (gbr|jumplink|privat)'),
                year: z.number().describe('Tax year, e.g. 2025'),
                period: z
                    .string()
                    .optional()
                    .describe(
                        'USt-VA only: which period, e.g. "2025-Q1". Omit for the annual forms. Without it a periodic form resolves to the NEWEST snapshot of that form — after a later quarter was captured, that is the wrong one.',
                    ),
                form: z.enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung']).describe('Form type'),
                keystore_path: z.string().describe('Path to the PKCS#12 TEST keystore (.pfx/.p12)'),
                pin: z.string().describe('Keystore PIN (used for this call only, never stored)'),
                snapshot_id: z.string().optional().describe('Specific snapshot (else the latest of that form)'),
            },
            annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
        },
        async (params) => {
            try {
                const refusal = submitFilingRefusal();
                if (refusal) return mcpErrorFrom(new Error(refusal));
                const result = await submitFiling({
                    entity: params.entity,
                    year: params.year,
                    formType: params.form,
                    period: params.period,
                    mode: 'test', // MCP is hard-limited to test transmissions
                    keystorePath: params.keystore_path,
                    pin: params.pin,
                    snapshotId: params.snapshot_id,
                });
                return mcpSuccess(result);
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── elster_lock_period ──────────────────────────────────────────────
    server.registerTool(
        'elster_lock_period',
        {
            title: 'Lock Tax Year (GoBD)',
            description:
                'Lock an entity’s tax year (Festschreibung) — mark the books final before filing. Writes an audit_log entry. Not reversible via MCP.',
            inputSchema: {
                entity: z
                    .string()
                    .default('artcode')
                    .describe('Ledger entity id as configured in steuererklaerung.json'),
                year: z.number().describe('Tax year, e.g. 2025'),
            },
            annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
        },
        async (params) => {
            try {
                return mcpSuccess(await lockLedgerPeriod(params.entity, params.year));
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── request_submission ──────────────────────────────────────────────
    server.registerTool(
        'request_submission',
        {
            title: 'Request submission to ELSTER (the person confirms)',
            description:
                'Ask the person to send a finished return to ELSTER. This does NOT send anything: it checks that the return is ready (snapshot, cross-checks, ERiC), refuses with the blockers if not, and otherwise queues a request whose summary the person reads in the app. The person types the keystore PIN themselves and the app signs off and sends. Afterwards call `assistant_await_approval` with the returned id to learn the outcome. Use mode "test" first (ELSTER discards it); "live" is the real transmission.',
            inputSchema: {
                entity: z.string().describe('Ledger entity id as configured in steuererklaerung.json'),
                form: z.enum(['ustva', 'euer', 'uste', 'gewst', 'feststellung']).describe('Which return'),
                year: z.number().describe('Tax year, e.g. 2025'),
                period: z.string().optional().describe('USt-VA only: YYYY-Qn or YYYY-MM'),
                mode: z.enum(['test', 'live']).default('test').describe('test = Testmerker, live = real'),
            },
            annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: false },
        },
        async (params) => {
            try {
                const out = await requestSubmission(params, assistantSessionId() ?? 'assistant');
                if (!out.ok) {
                    return mcpSuccess({
                        status: 'refused',
                        message: 'The return is not ready to be sent. Nothing was queued.',
                        blockers: out.blockers,
                    });
                }
                return mcpSuccess({
                    status: 'approval_pending',
                    id: out.record.id,
                    message: `Waiting for the person. Call assistant_await_approval with id ${out.record.id}.`,
                });
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );

    // ── elster_zve (zu versteuerndes Einkommen je Veranlagungsjahr, mit Herkunft) ──
    server.registerTool(
        'elster_zve',
        {
            title: 'zu versteuerndes Einkommen (zvE) per assessment year',
            description:
                'The zu versteuerndes Einkommen (zvE, taxable income, §2 Abs. 5 EStG) of one assessment year — the figure income-dependent programmes (financing, subsidies with an income cap) ask for. Omit `year` to list every recorded year. EVERY result states its provenance in `herkunft`: "bescheid" = read off the Einkommensteuerbescheid and recorded with a reference to that document (`belegId`, e.g. paperless:2900) plus the capture date — binding; "schaetzung" = derived from this app\'s own ESt calculation, an ESTIMATE that is NEVER a Bescheid value and is only returned when `include_estimate` is set. Never treat a "schaetzung" as assessed. Returns the amount, year and provenance only — no document content, no Steuernummer, no Steuer-ID. Averaging years, family surcharges and any funding-programme tier logic are OUT OF SCOPE here: this returns one year\'s value, the consumer applies the programme rules.',
            inputSchema: {
                year: z.number().optional().describe('Veranlagungsjahr, e.g. 2024. Omit to list all recorded years.'),
                entity: z
                    .string()
                    .optional()
                    .describe('Workspace entity id (gbr|jumplink|privat); defaults to the privat entity'),
                include_estimate: z
                    .boolean()
                    .optional()
                    .describe(
                        'With `year`, and only when no Bescheid value is recorded: fall back to the app’s own ESt estimate, labelled herkunft="schaetzung". Default false.',
                    ),
            },
            annotations: { readOnlyHint: true, openWorldHint: false },
        },
        async (params) => {
            try {
                if (params.year == null) return mcpSuccess(listZvE({ entityId: params.entity }));
                return mcpSuccess(
                    getZvE(params.year, {
                        entityId: params.entity,
                        fallback: params.include_estimate ? 'schaetzung' : undefined,
                    }),
                );
            } catch (err) {
                return mcpErrorFrom(err);
            }
        },
    );
}

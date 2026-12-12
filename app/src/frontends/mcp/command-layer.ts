/**
 * The MCP server's writes as commands (ADR 0006 point 4: every write is a command).
 *
 * Every tool with `readOnlyHint: false` becomes a registered action named after the tool, with
 * the tool's own zod `inputSchema` as its input schema and `schemaVersion: 1`. A call runs as a
 * command: a fresh UUIDv7 id, the input validated against the schema, the action run, and a row
 * in the command journal — accepted with the answer, or rejected with the reason.
 *
 * WHERE THIS WRAPPER SITS. It must wrap the ACTUAL execution and not the queueing, so it is
 * installed AFTER the approval router and after the write guard:
 *
 *   - The router is installed first, the guard second, so the router's handler runs first. A
 *     call that needs approval is QUEUED there and returns — it never reaches the guard, and with
 *     the command layer inside the guard it never reaches the journal either. A queued call is
 *     not a command yet.
 *   - An APPROVED call is executed later through the router's own handle, which reaches the
 *     guard's handler and from there the command layer — exactly one journal row.
 *   - A read tool never enters this wrapper at all.
 *
 * ## What an action touches beyond the ledger (ADR 0006 point 5)
 *
 * A `local` action's writes and its journal row commit in ONE transaction. That is only safe when
 * the action writes NOTHING else — no network, no subprocess. An `external` action may reach out
 * to Paperless, Qonto, FinTS, ERiC/ELSTER, a mail server or an LLM, and holding a write
 * transaction open across such a wait would block every other writer on the ledger for the length
 * of the call.
 *
 * So every write tool is classified, EXPLICITLY, in {@link TOOL_EFFECTS}. The rule:
 *
 *   - `external` when the handler can reach the network (HTTP, SMTP/IMAP, FinTS, ERiC/ELSTER,
 *     Paperless or another remote DMS, WebDAV/CalDAV, an LLM) or spawn a process.
 *   - `local` when it writes only the SQLite ledger (or a local file).
 *   - When in doubt: `external`. An `external` action only loses the atomicity of the journal row;
 *     a mislabelled `local` action would hold the ledger's write lock across a network call.
 *
 * A write tool that is NOT in the table runs as `external` and says so once on stderr — the table
 * is the place to fix it, not a silent default.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { isAssistantServer } from '../../core/actions/assistant/change-log.ts';
import { CURRENT_EPOCH, executeCommand } from '../../core/commands/execute.ts';
import { uuidv7 } from '../../core/commands/envelope.ts';
import { deviceId } from '../../core/commands/device.ts';
import type { PreconditionConflict } from '../../core/commands/preconditions.ts';
import {
    defineAction,
    registerAction,
    getAction,
    type ActionEffects,
    type CommandContext,
} from '../../core/commands/registry.ts';
import { mcpError } from './types.ts';
import { generatedCatalogAction } from './catalog-tools.ts';
import {
    EXPECTED_ROW_HASH_DESCRIPTION,
    preconditionFieldOf,
    preconditionOf,
    preconditionsOf,
    stripPreconditionField,
} from './preconditions.ts';

type Handler = (...a: unknown[]) => unknown;

/**
 * Every write tool and what it touches beyond the ledger.
 *
 * The table is EXPLICIT and COMPLETE: a test asserts that every tool with `readOnlyHint: false`
 * is in here and that every entry names a tool that exists. A new write tool that is not listed
 * here runs as `external` and logs once — the safe side — but the test fails, so the table gets
 * filled in.
 */
export const TOOL_EFFECTS: Record<string, ActionEffects> = {
    // ── Contacts: the ledger only ───────────────────────────────────────────────────────────
    save_contact: 'local',
    remove_contact: 'local',

    // ── Contracts: the ledger only ─────────────────────────────────────────────────────────
    contracts_save: 'local',
    contracts_archive: 'local',
    contracts_link_transaction: 'local',
    contracts_link_document: 'local',

    // ── Document rules: a local rules file, no ledger, no network ───────────────────────────
    dokumentregel_merken: 'local',
    dokumentregel_entfernen: 'local',

    // ── ELSTER decisions: the ledger only ─────────────────────────────────────────────────
    // These read the enriched booking list, which the presenter session builds from the EÜR
    // aggregate AND the document list. With Paperless as the DMS, BOTH are HTTP calls — so the
    // decision tools are `external` even though their write goes to the ledger.
    hinweise_ok: 'external',
    buchung_bestaetigen: 'external',
    erstattung_entscheiden: 'external',
    buchung_aufteilen: 'external',
    projekt_zuordnen: 'external',
    // The laufende costs read the store directly (`searchAccountKeys`), never the session — local.
    laufende_kosten_entscheiden: 'local',
    // A manual classification decision is a pure ledger write — no read of the session at all.
    record_classification: 'local',
    elster_lock_period: 'local',

    // ── The filing register ────────────────────────────────────────────────────────────────
    record_filing: 'local',
    remove_filing: 'local',
    attach_filing_document: 'local',
    detach_filing_document: 'local',

    // ── Paperless: a remote DMS ─────────────────────────────────────────────────────────────
    paperless_update_document: 'external',
    paperless_upload_document: 'external',
    paperless_create_correspondent: 'external',
    link_documents: 'external',

    // ── Qonto: a remote accounting back-end ─────────────────────────────────────────────────
    create_outgoing_invoice_draft: 'external',
    qonto_finalize_invoice: 'external',

    // ── The DMS workflow: the back-end may BE Paperless, and the match reads a document ─────
    dms_apply_metadata: 'external',
    dms_set_payment_status: 'external',
    dms_apply_reconcile_open_items: 'external',
    dms_apply_fints_statements: 'external',

    // ── Across the systems ──────────────────────────────────────────────────────────────────
    match_transaction_to_document: 'external',
    push_document_to_qonto: 'external',
    match_document_to_store_transaction: 'external',

    // ── Mail: IMAP/SMTP ─────────────────────────────────────────────────────────────────────
    belege_mail_abrufen: 'external',

    // ── Filings: a snapshot may read Paperless, a submission talks to ERiC ──────────────────
    create_filing_snapshot: 'external',
    record_web_filing: 'external',
    sign_off_filing: 'external',
    revoke_signoff: 'local',
    submit_filing: 'external',
    request_submission: 'external',

    // ── Invoices: the provider may BE Qonto ─────────────────────────────────────────────────
    invoices_create_draft: 'external',
    invoices_project_set: 'external',
    invoices_delete_draft: 'external',
    invoices_finalize: 'external',
    invoices_mark_paid: 'external',
    invoices_cancel: 'external',
    invoices_doppelzahlung_decide: 'external',
    forderungen_mahnung_versandt: 'external',
};

export interface CommandLayerOptions {
    /** Where the journal lives. Defaults to the app's ledger. */
    dbPath?: string;
    /** This device's id. Defaults to the id in the app's data directory. */
    device?: string;
    /** Where the commands come from. Defaults to `assistant` under `STEUER_ASSISTANT=1`, else `mcp`. */
    origin?: 'mcp' | 'assistant';
    /** The clock. Defaults to the system clock. */
    now?: () => Date;
}

/**
 * The origin a command from this server has: the app's own assistant pane, or an external client
 * (Claude Code, ChatGPT, …) talking to the registered MCP server.
 */
export function commandOrigin(env: Record<string, string | undefined> = process.env): 'mcp' | 'assistant' {
    return isAssistantServer(env) ? 'assistant' : 'mcp';
}

/** The reason when a tool result is an MCP error (`isError: true`), else `null`. */
export function toolRejection(answer: unknown): string | null {
    const r = answer as { isError?: boolean; content?: { text?: unknown }[] } | null | undefined;
    if (!r?.isError) return null;
    const text = r.content?.[0]?.text;
    return typeof text === 'string' && text !== '' ? text : 'The tool reported an error.';
}

/** The write tools that ran as `external` because nobody classified them — reported once each. */
const unclassifiedReported = new Set<string>();

/**
 * The conflicts a command's answer carries, or `null` when the answer is not a conflict.
 *
 * A conflict answer is the shape the command layer builds: `{ conflict: [...] }`. The check is
 * on the SHAPE, not on the status — the answer travels through the journal, and a replayed
 * command gets the stored answer back.
 */
export function conflictOf(answer: unknown): PreconditionConflict[] | null {
    const r = answer as { conflict?: unknown } | null | undefined;
    if (!r || !Array.isArray(r.conflict)) return null;
    return r.conflict as PreconditionConflict[];
}

/**
 * The text of a conflict, for the MCP error result.
 *
 * It says that the row changed since it was read, and carries the current hash and the row — so
 * the agent can compare, re-read and try again instead of guessing what the other device did.
 */
export function conflictText(conflicts: PreconditionConflict[]): string {
    const rows = conflicts.map((c) => ({
        table: c.table,
        key: c.key,
        expected: c.expected,
        actual: c.actual,
        row: c.row,
    }));
    return (
        'The row changed since you read it, so nothing was written. Re-read the row and send the ' +
        'command again with the current rowHash. Current state: ' +
        JSON.stringify(rows, null, 2)
    );
}

/**
 * What a write tool does beyond the ledger.
 *
 * A tool that is not in {@link TOOL_EFFECTS} runs as `external` — the safe side — and says so
 * once on stderr, so a missing entry is noticed instead of silently weakening the journal's
 * atomicity.
 */
export function toolEffects(name: string): ActionEffects {
    const known = TOOL_EFFECTS[name];
    if (known) return known;
    if (!unclassifiedReported.has(name)) {
        unclassifiedReported.add(name);
        console.error(
            `[commands] the write tool ${name} is not in TOOL_EFFECTS — it runs as 'external' until it is classified.`,
        );
    }
    return 'external';
}

/**
 * Install the command layer over `server.registerTool`.
 *
 * The wrapper only touches WRITE tools — the ones whose own `readOnlyHint: false` says they
 * change something. A read tool is not a command and leaves no journal row.
 */
export function routeWritesThroughCommands(server: McpServer, opts: CommandLayerOptions = {}): void {
    const orig = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
    const origin = opts.origin ?? commandOrigin();

    server.registerTool = ((
        name: string,
        config: {
            annotations?: { readOnlyHint?: boolean };
            inputSchema?: unknown;
            description?: string;
            title?: string;
        },
        cb: Handler,
    ) => {
        if (config?.annotations?.readOnlyHint !== false || typeof cb !== 'function') {
            return orig(name, config, cb);
        }

        // The action: the tool's own name, its own input schema, version 1. The schema is the
        // tool's `inputSchema` — a raw zod shape — wrapped in the object the registry wants.
        // A tool with a precondition ALSO takes the `expected_row_hash` field (`expectedRowHash` on a generated tool): it is part of the
        // tool's contract with the caller, but not of the action's own data — it is stripped
        // before the handler sees it and becomes the envelope's precondition.
        //
        // The field goes into the REGISTERED schema, not only into the action's: the SDK parses
        // the arguments against the registered schema and hands the PARSED result to the handler.
        // A zod object drops the keys its schema does not name, so a field only the action knows
        // would be stripped before it ever arrived.
        const guarded = preconditionOf(name) !== null;
        const shape = { ...((config.inputSchema ?? {}) as z.ZodRawShape) };
        if (guarded) {
            shape[preconditionFieldOf(name)] = z.string().nullable().optional().describe(EXPECTED_ROW_HASH_DESCRIPTION);
        }
        const registered: typeof config = guarded ? { ...config, inputSchema: shape } : config;
        // A GENERATED catalog tool runs a catalog action, so its command IS the catalog action:
        // the same name, the same schema version, the same input schema, the same description and
        // the same `effects`. Only the transport's wrapper differs — the tool's handler instead of
        // the catalog's `run`, so the answer comes back in the MCP shape the caller expects.
        //
        // Without this the effects would come from {@link TOOL_EFFECTS}, which knows only the
        // hand-written tools, and a `local` catalog action would run as `external`: it would lose
        // the atomicity of its journal row for no reason.
        const catalog = generatedCatalogAction(name);
        const action = catalog
            ? {
                  ...catalog,
                  input: z.object(shape),
                  run: async (input: unknown, context?: CommandContext) =>
                      cb(guarded ? stripPreconditionField(input, name) : input, context?.extra ?? {}),
                  // A generated tool answers like every other tool: a failure it REPORTED (an MCP
                  // error) keeps its writes and is journalled as `rejected`. The catalog's own
                  // action has no `rejection`, so the tool's shape decides — the same rule the
                  // hand-written tools follow.
                  rejection: toolRejection,
              }
            : defineAction({
                  name,
                  schemaVersion: 1,
                  input: z.object(shape),
                  // The tool's OWN description is the action's description: the same words for the same
                  // write, so a later catalog rename cannot drift away from what the MCP server tells
                  // an agent today.
                  description: config.description ?? config.title ?? name,
                  // What the tool does beyond the ledger — the table says it; an unlisted tool is
                  // 'external' and says so once.
                  effects: toolEffects(name),
                  // The tool's own handler is the action's work: the command runs exactly what the
                  // tool would have run, and the tool's result is the command's answer.
                  run: async (input: unknown, context?: CommandContext) =>
                      cb(guarded ? stripPreconditionField(input, name) : input, context?.extra ?? {}),
                  rejection: toolRejection,
              });
        // A tool registered twice under one name would mean two commands with one name.
        if (!getAction(name)) registerAction(action);

        return orig(name, registered, async (...a: unknown[]) => {
            const args = (a[0] ?? {}) as Record<string, unknown>;
            const extra = a[1];
            const device = opts.device ?? deviceId();
            const result = await executeCommand(
                {
                    id: uuidv7(opts.now?.() ?? new Date()),
                    device,
                    epoch: CURRENT_EPOCH,
                    action: name,
                    schema: 1,
                    input: args,
                    origin,
                    preconditions: guarded ? preconditionsOf(name, args) : undefined,
                    createdAt: (opts.now?.() ?? new Date()).toISOString(),
                },
                { dbPath: opts.dbPath, origin, now: opts.now, context: { extra }, action },
            );
            // A conflict is an ERROR for the caller: the row it wanted to change has changed.
            // The text says so and carries the current hash and the row, so the agent can re-read
            // and try again — instead of a success-looking answer that changed nothing.
            const conflict = conflictOf(result.answer);
            if (conflict) return mcpError(conflictText(conflict));
            // The command's answer IS the handler's result — the caller sees what it saw before.
            return (result.answer ?? null) as unknown;
        });
    }) as typeof server.registerTool;
}

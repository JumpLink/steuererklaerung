/**
 * Which approval each write tool of this app's MCP server needs when the assistant calls it
 * (ADR 0008, which replaces the A/B split of ADR 0005). Every tool annotated `readOnlyHint: false`
 * is in exactly ONE of the three lists below; `dev/check-assistant-tiers.js`
 * (`check:assistant-tiers`) fails the build for a write tool in none, so adding one forces the
 * decision in the commit that adds it.
 *
 * The lists are the one thing maintained by hand. The catalogue of readable tools is not: it is
 * `mcp.groups` plus each tool's own `readOnlyHint` (ADR 0003), so there is no second list of reads
 * to drift. A tier is a judgement about consequences and cannot be derived from an annotation.
 *
 * Plain data on purpose — no `@lotsman/*` import, so this file is not an AI site for `check:ai` and
 * the gate script can read the arrays without loading TypeScript. {@link HOST_CONFIRMED_TOOLS} is
 * shaped like lotsman's `HostToolMatch` so the pane can hand it over as `hostTools.hostConfirmed`.
 */

import { MCP_SERVER_NAME } from '../mcp-clients.ts';

/**
 * Approval — the call is queued, the person decides in the app, and only then does the server run
 * it. What lands here is hard to undo or in someone's name: a Festschreibung, a cancellation that
 * leaves a Stornorechnung, and a submission to ELSTER (`request_submission`, which the app's own
 * dialog completes with the keystore PIN the assistant never sees).
 */
export const APPROVAL_TOOLS = ['elster_lock_period', 'invoices_cancel', 'request_submission'] as const;

/**
 * Approval tools that queue themselves: `request_submission` checks readiness first and stores a
 * structured summary for the app's own dialog, so the server must not wrap it in the generic queue.
 */
export const SELF_QUEUEING_TOOLS = ['request_submission'] as const;

/**
 * Withheld — never registered for the assistant, so it does not appear in `tools/list` at all.
 * `submit_filing` takes the keystore PIN as an argument: an agent that sees the field asks the
 * person for the PIN in the chat, and the PIN then goes to the model provider before any refusal
 * could run. `sign_off_filing` is the person's own confirmation of a return; the assistant asks for
 * it through `request_submission`, whose dialog signs off and sends in one step.
 */
export const WITHHELD_TOOLS = ['submit_filing', 'sign_off_filing'] as const;

/**
 * Autonomous — the assistant just does it. The server takes a backup before the session's first
 * write and logs every call, which is what makes the deletions here tolerable: the person can undo
 * the session from the backup.
 */
export const AUTONOMOUS_TOOLS = [
    'revoke_signoff',
    'remove_filing',
    'remove_contact',
    'invoices_delete_draft',
    'detach_filing_document',
    'save_contact',
    'contracts_save',
    'contracts_archive',
    'contracts_link_transaction',
    'contracts_link_document',
    'match_transaction_to_document',
    'push_document_to_qonto',
    'dms_apply_metadata',
    'dms_set_payment_status',
    'dms_apply_reconcile_open_items',
    'dms_apply_fints_statements',
    'link_documents',
    'dokumentregel_merken',
    'dokumentregel_entfernen',
    'belege_mail_abrufen',
    'hinweise_ok',
    'buchung_bestaetigen',
    'erstattung_entscheiden',
    'buchung_aufteilen',
    'projekt_zuordnen',
    'laufende_kosten_entscheiden',
    'record_classification',
    'create_filing_snapshot',
    'record_web_filing',
    'invoices_create_draft',
    'invoices_project_set',
    'invoices_finalize',
    'invoices_mark_paid',
    'invoices_doppelzahlung_decide',
    'forderungen_mahnung_versandt',
    'paperless_update_document',
    'paperless_upload_document',
    'paperless_create_correspondent',
    'create_outgoing_invoice_draft',
    'qonto_finalize_invoice',
    'match_document_to_store_transaction',
    'record_filing',
    'attach_filing_document',
] as const;

export type WriteTier = 'autonomous' | 'approval' | 'withheld';

const TIER_OF: ReadonlyMap<string, WriteTier> = new Map<string, WriteTier>([
    ...AUTONOMOUS_TOOLS.map((name): [string, WriteTier] => [name, 'autonomous']),
    ...APPROVAL_TOOLS.map((name): [string, WriteTier] => [name, 'approval']),
    ...WITHHELD_TOOLS.map((name): [string, WriteTier] => [name, 'withheld']),
]);

/** Prefixes an agent may put in front of a tool name: `steuererklaerung.x` (ACP) or `steuererklaerung_x` (opencode). */
const SERVER_PREFIXES = [`${MCP_SERVER_NAME}.`, `${MCP_SERVER_NAME}_`];

/**
 * The tier of a tool, or `null` when the name is not a write tool of this app (a read, or something
 * that is not ours at all). The name arrives from the agent, so case, padding and the server prefix
 * must not decide the answer.
 */
export function writeTierOf(name: string): WriteTier | null {
    let key = name.trim().toLowerCase();
    for (const prefix of SERVER_PREFIXES) {
        if (key.startsWith(prefix)) {
            key = key.slice(prefix.length);
            break;
        }
    }
    return TIER_OF.get(key) ?? null;
}

/**
 * The withheld tools by the MCP name lotsman matches on (`steuererklaerung.submit_filing`), for
 * `hostTools.hostConfirmed`. The server never registers them for the assistant; if it ever did, the
 * pane would route the call to the app's own dialog instead of lotsman's.
 */
export const HOST_CONFIRMED_TOOLS: readonly { readonly name: string }[] = WITHHELD_TOOLS.map((tool) => ({
    name: `${MCP_SERVER_NAME}.${tool}`,
}));

/**
 * The effective tier of every tool an agent can be offered, at all four autonomy levels
 * (ADR 0008, issue #304 step 2c PR 7).
 *
 * One pinned table. It is the proof that moving the tiers from name lists into action fields
 * changed nothing an agent or the person can notice: a tool keeps its outcome at every level, or
 * this test names the one that moved.
 *
 * The outcome of a call at a level is one of:
 *   - `read`        a read: never queued, never backed up, visible at every level;
 *   - `absent`      the tool is not offered (`read-only` offers no write; a withheld write is
 *                   never offered at any level, `full` included);
 *   - `runs`        the call runs at once (backup before the first write, one change-log line);
 *   - `queues`      the generic queue holds the call until the person decides;
 *   - `self-queues` the tool queues its own request (the app completes it, the PIN or TAN is the
 *                   person's) — at EVERY level, `full` included.
 */
import { describe, expect, it } from '@gjsify/unit';

import { ASSISTANT_AUTONOMY_LEVELS } from '../../../src/core/config/schema/app-settings.ts';
import type { AssistantAutonomy } from '../../../src/core/config/schema/app-settings.ts';
import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { needsApproval } from '../../../src/core/actions/assistant/autonomy.ts';
import { isSelfQueueing, writeTierOf } from '../../../src/core/actions/assistant/write-tiers.ts';
import { registerCatalogToolTiersForAllGroups } from '../../../src/frontends/mcp/catalog-registry.ts';
import { describeMcpTools } from '../../../src/frontends/mcp/server.ts';

/** The order of the columns in every signature below. */
const LEVELS: readonly AssistantAutonomy[] = ['autonomous', 'confirm-writes', 'read-only', 'full'];

type Outcome = 'read' | 'absent' | 'runs' | 'queues' | 'self-queues' | 'untiered';

function outcomeOf(name: string, readOnly: boolean, level: AssistantAutonomy): Outcome {
    if (readOnly) return 'read';
    if (level === 'read-only') return 'absent';
    const tier = writeTierOf(name);
    if (tier === null) return 'untiered';
    if (tier === 'withheld') return 'absent';
    if (isSelfQueueing(name)) return 'self-queues';
    return needsApproval(name, level) ? 'queues' : 'runs';
}

/** Signature → the tools that have it, sorted. */
function tierMap(): Record<string, string[]> {
    registerCatalogToolTiersForAllGroups();
    const ctx = { config: DEFAULT_SYNC_CONFIG } as unknown as AppContext;
    const map: Record<string, string[]> = {};
    for (const group of describeMcpTools(ctx)) {
        for (const tool of group.tools) {
            const signature = LEVELS.map((level) => outcomeOf(tool.name, tool.readOnly, level)).join(' / ');
            (map[signature] ??= []).push(tool.name);
        }
    }
    for (const names of Object.values(map)) names.sort();
    return Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
}

/** Tools the server never lists for an agent — with the reason. They must stay out of every map. */
const NEVER_OFFERED: readonly string[] = [
    'submit_filing',
    'sign_off_filing',
    'fetch_prefilled_data',
    'send_tax_office_message',
    'settle_tax_office_message',
    'init_archive_key',
    'rotate_archive_key',
    'save_mailbox_password',
    'manage_elster_pin',
    'setup_eric',
];

export default async () => {
    await describe('the tier map of every agent-visible tool', async () => {
        await it('knows the four autonomy levels in the order of the table', async () => {
            expect([...LEVELS].sort()).toStrictEqual([...ASSISTANT_AUTONOMY_LEVELS].sort());
        });

        await it('gives every tool the same outcome at every level as before', async () => {
            const actual = tierMap();
            if (process.env.TIER_MAP_PRINT)
                console.log(`TIER_MAP_BEGIN\n${JSON.stringify(actual, null, 4)}\nTIER_MAP_END`);
            expect(actual).toStrictEqual(EXPECTED);
        });

        await it('never offers the submission or the sign-off to an agent, at any level', async () => {
            const signatureOf = (name: string): string | null =>
                Object.entries(tierMap()).find(([, names]) => names.includes(name))?.[0] ?? null;
            for (const name of NEVER_OFFERED) {
                const signature = signatureOf(name);
                // Either not a tool at all, or absent at all four levels.
                expect(signature === null || signature === 'absent / absent / absent / absent').toBe(true);
            }
        });
    });
};

/** Generated against origin/main (e42f328a), before any tool moved. */
const EXPECTED: Record<string, string[]> = {
    'queues / queues / absent / runs': [
        'cancel_outgoing_invoice',
        'cancel_qonto_invoice',
        'delete_receipt',
        'finalize_outgoing_invoice',
        'finalize_qonto_invoice',
        'lock_period',
        'merge_duplicate_invoices',
        'send_qonto_invoice',
        'send_recurring_invoice_email',
        'write_deadlines_ics',
        'write_recurring_invoices_ics',
        'write_revenue_listing',
    ],
    'read / read / read / read': [
        'aufgabebilanz_report',
        'build_revenue_listing',
        'calculate_available_funds',
        'camt_export_list',
        'camt_export_search',
        'camt_export_summary',
        'check_apis',
        'check_submit_readiness',
        'check_tax_office_message',
        'compute_cross_checks',
        'compute_financing_documents',
        'compute_financing_need',
        'compute_financing_scenarios',
        'compute_household_budget',
        'current_time_tracking',
        'est_report',
        'euer_report',
        'explain_figure',
        'feststellung_report',
        'financing_loan_plan',
        'financing_max_loan',
        'financing_mix',
        'find_duplicate_invoices',
        'generate_est_xml',
        'generate_euer_xml',
        'generate_feststellung_xml',
        'generate_gewst_xml',
        'generate_sepa_qr',
        'generate_uste_xml',
        'generate_ustva_xml',
        'get_approval_request',
        'get_command_journal_entry',
        'get_contract',
        'get_dms_document',
        'get_document_origin',
        'get_invoice_capabilities',
        'get_invoice_project',
        'get_invoices_overview',
        'get_outgoing_invoice',
        'get_paperless_correspondent',
        'get_paperless_custom_field',
        'get_paperless_document',
        'get_paperless_document_assignment',
        'get_paperless_document_type',
        'get_paperless_mail_account',
        'get_paperless_mail_rule',
        'get_paperless_processed_mail_item',
        'get_paperless_processing_status',
        'get_paperless_tag',
        'get_paperless_task',
        'get_project',
        'get_qonto_bank_account',
        'get_qonto_organisation',
        'get_qonto_statement',
        'get_qonto_transaction',
        'get_reconciliation_status',
        'get_store_reconciliation_status',
        'get_sync_status',
        'get_tax_account_report',
        'gewst_report',
        'ledger_status',
        'list_approval_requests',
        'list_assessment_differences',
        'list_backups',
        'list_bookings_to_review',
        'list_command_journal',
        'list_contacts',
        'list_contract_deadlines',
        'list_contracts',
        'list_devices',
        'list_dms_correspondents',
        'list_dms_document_types',
        'list_dms_inbox',
        'list_dms_tags',
        'list_document_rules',
        'list_due_recurring_invoices',
        'list_duplicate_payments',
        'list_filing_documents',
        'list_filing_events',
        'list_filing_snapshots',
        'list_filings',
        'list_fints_accounts',
        'list_fints_tan_methods',
        'list_hints',
        'list_import_batches',
        'list_inwx_invoices',
        'list_open_items',
        'list_open_tax_payments',
        'list_outgoing_invoices',
        'list_paperless_correspondents',
        'list_paperless_custom_fields',
        'list_paperless_document_types',
        'list_paperless_mail_accounts',
        'list_paperless_mail_rules',
        'list_paperless_processed_mail',
        'list_paperless_tags',
        'list_pending_changes',
        'list_project_rules',
        'list_prefilled_data',
        'list_projects',
        'list_qonto_bank_accounts',
        'list_qonto_clients',
        'list_qonto_invoices',
        'list_qonto_statements',
        'list_receivables',
        'list_recurring_costs',
        'list_recurring_schedules',
        'list_refunds',
        'list_splits',
        'list_tax_office_messages',
        'list_time_entries',
        'list_upcoming_deadlines',
        'match_contract',
        'match_payment',
        'plan_fints_statements',
        'plan_reconcile_open_items',
        'preview_recurring_invoice_email',
        'propose_document_metadata',
        'qonto_export_list',
        'qonto_export_search',
        'qonto_export_summary',
        'query_tax_account',
        'read_decision_log',
        'read_e_invoice',
        'read_eric_status',
        'read_master_data',
        'read_period_status',
        'read_signoff_status',
        'read_zve',
        'search_paperless_documents',
        'search_qonto_transactions',
        'search_transactions',
        'show_config',
        'show_mail_config',
        'show_project_result',
        'suggest_contract_from_document',
        'suggest_link_candidates',
        'suggest_paid_invoices',
        'suggest_projects',
        'suggest_zve',
        'summarize_transactions',
        'tax_return_plan',
        'time_report',
        'uste_report',
        'ustva_report',
        'validate_config',
        'validate_est_eric',
        'validate_euer_eric',
        'validate_feststellung_eric',
        'validate_gewst_eric',
        'validate_uste_eric',
        'validate_ustva_eric',
    ],
    'runs / queues / absent / runs': [
        'add_document_rule',
        'add_project',
        'add_time_entry',
        'apply_document_metadata',
        'apply_fints_statements',
        'apply_proposal',
        'apply_reconcile_open_items',
        'archive_contract',
        'assign_account',
        'assign_project',
        'assign_time_project',
        'attach_filing_document',
        'aufgabebilanz_export',
        'auto_link_offene_belege',
        'claim_support_prompt',
        'classify_documents',
        'clear_invoice_project',
        'confirm_beleg_decision',
        'confirm_classification',
        'create_backup',
        'create_filing_snapshot',
        'create_invoice_from_time',
        'create_outgoing_invoice_draft',
        'create_paperless_correspondent',
        'create_recurring_invoice_draft',
        'decide_contract_transaction',
        'decide_duplicate_payment',
        'decide_recurring_cost',
        'delete_outgoing_invoice_draft',
        'detach_filing_document',
        'download_inwx_invoices',
        'draft_reminder',
        'est_intake_entlastung',
        'est_intake_haushalt',
        'est_intake_kinderbetreuung',
        'est_intake_lohnersatz',
        'extract_incoming_invoice_fields',
        'extract_outgoing_invoice_fields',
        'import_account_file',
        'import_amazon_receipts',
        'import_bmf_rates',
        'import_contacts',
        'import_filing_protocols',
        'import_inwx_invoices',
        'import_time_csv',
        'ledger_import',
        'ledger_init',
        'link_contract_document',
        'link_document_to_transaction',
        'link_documents',
        'link_refund',
        'mail_fetch',
        'mark_hint_done',
        'mark_outgoing_invoice_paid',
        'mark_reminder_sent',
        'match_document_to_store_transaction',
        'match_qonto_paperless',
        'match_transaction_to_document',
        'notify_deadlines',
        'notify_recurring_invoices',
        'outgoing_invoice_pdf',
        'outgoing_invoice_xml',
        'push_document_to_qonto',
        'reconcile_recurring_invoices',
        'reconcile_store_batch',
        'record_classification_decision',
        'record_classification_decision_with_log',
        'record_filing',
        'record_filing_event',
        'record_invoice_mail_attempt',
        'record_invoice_sent',
        'record_web_filing',
        'record_zve',
        'reject_refund_candidate',
        'remember_document_rule_from_document',
        'remember_project_rule',
        'remember_rule',
        'remove_classification_decision',
        'remove_connection',
        'remove_contact',
        'remove_document_rule',
        'remove_entity',
        'remove_filing',
        'remove_filing_event',
        'remove_kind',
        'remove_mailbox',
        'remove_project',
        'remove_project_rule',
        'remove_tax_office_message',
        'remove_time_entry',
        'remove_zve',
        'resolve_refund',
        'review_document_metadata',
        'revoke_signoff',
        'save_aufwand_regeln',
        'save_contact',
        'save_contract',
        'save_document_rules',
        'save_elster_betrieb',
        'save_elster_flags',
        'save_elster_submitter',
        'save_elster_tax_number',
        'save_elster_uste',
        'save_entity_country',
        'save_est_jahr',
        'save_est_person',
        'save_needle_list',
        'save_outgoing_invoice_draft',
        'save_schedule',
        'save_split',
        'seed_demo',
        'set_invoice_project',
        'set_payment_status',
        'set_project_assignment',
        'set_schedule_project',
        'setup_mailbox',
        'setup_paperless_fields',
        'start_tracking',
        'stop_tracking',
        'store_receipt',
        'sync_transactions',
        'trash_paperless_document',
        'unassign_project',
        'unassign_split',
        'undo_beleg_confirmation',
        'undo_document_rule',
        'undo_import_batch',
        'unlink_document_from_transaction',
        'update_entity',
        'update_filing_event',
        'update_inwx_invoices',
        'update_paperless_document',
        'update_project',
        'update_qonto_invoice',
        'update_receipt_metadata',
        'update_time_entry',
        'upload_paperless_document',
        'upsert_kind',
        'validate_filing_snapshot',
        'write_filing_xml',
        'write_pruefblatt',
        'write_tax_office_message',
    ],
    'self-queues / self-queues / absent / self-queues': ['request_bank_fetch', 'request_submission'],
};

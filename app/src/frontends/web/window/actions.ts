/**
 * The writes a browser may ask for: those the window has a button for and that are not the person's alone.
 *
 * An action with `personOnly` never goes into this list. Whoever has the token of the server may use it, and an agent with a
 * terminal can read that token; what an agent must not do stays with the app itself and the terminal: submitting,
 * credentials, the limits of the assistant, the devices, where data and backups go.
 */

export const WEB_ACTIONS: ReadonlySet<string> = new Set([
    // Bookings and accounts
    'assign_account',
    'confirm_classification',
    'decide_duplicate_payment',
    'decide_recurring_cost',
    'import_account_file',
    'import_bmf_rates',
    'link_refund',
    'record_classification_decision',
    'reject_refund_candidate',
    'remember_rule',
    'remove_classification_decision',
    'remove_connection',
    'resolve_refund',
    'save_split',
    'sync_transactions',
    'unassign_split',

    // Receipts and documents
    'auto_link_offene_belege',
    'classify_documents',
    'confirm_beleg_decision',
    'delete_receipt',
    'extract_outgoing_invoice_fields',
    'link_document_to_transaction',
    'mail_fetch',
    'remember_document_rule_from_document',
    'review_document_metadata',
    'setup_paperless_fields',
    'store_receipt',
    'undo_beleg_confirmation',
    'undo_document_rule',
    'unlink_document_from_transaction',
    'update_receipt_metadata',

    // Invoices, contacts, contracts
    'archive_contract',
    'cancel_outgoing_invoice',
    'clear_invoice_project',
    'create_invoice_from_time',
    'create_recurring_invoice_draft',
    'decide_contract_transaction',
    'delete_outgoing_invoice_draft',
    'draft_reminder',
    'finalize_outgoing_invoice',
    'import_contacts',
    'link_contract_document',
    'mark_outgoing_invoice_paid',
    'mark_reminder_sent',
    'reconcile_recurring_invoices',
    'remove_contact',
    'save_contact',
    'save_contract',
    'save_outgoing_invoice_draft',
    'save_schedule',
    'set_invoice_project',
    'suggest_contract_from_document',

    // Projects and time
    'add_project',
    'add_time_entry',
    'assign_project',
    'assign_time_project',
    'remember_project_rule',
    'remove_project',
    'remove_project_rule',
    'remove_time_entry',
    'start_tracking',
    'stop_tracking',
    'unassign_project',
    'update_project',
    'update_time_entry',

    // Tax returns, up to but not including the submission
    'apply_proposal',
    'check_tax_office_message',
    'create_filing_snapshot',
    'mark_hint_done',
    'record_filing',
    'record_filing_event',
    'remove_filing_event',
    'remove_tax_office_message',
    'update_filing_event',
    'validate_filing_snapshot',
    'write_tax_office_message',

    // Settings of an entity
    'check_apis',
    'claim_support_prompt',
    'remove_entity',
    'remove_kind',
    'save_aufwand_regeln',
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
    'update_entity',
    'upsert_kind',
]);

/**
 * Settings that are the person's alone for an agent, and that the owner opened for the browser (2026-12-27): tax
 * master data, the receipt store and the invoicing. Each is open for some of its fields only, `settings-rules.ts`
 * says which: an address that gets a stored password, and the password, stay with the app itself.
 */
export const WEB_SETTINGS = ['patch_entity_section', 'save_entity_dms', 'save_entity_invoicing'] as const;
export type WebSetting = (typeof WEB_SETTINGS)[number];

/** Everything the server takes from a browser. */
export const FOR_THE_BROWSER: ReadonlySet<string> = new Set([...WEB_ACTIONS, ...WEB_SETTINGS]);

/** What the window also calls and a browser gets no way to, although it is not the person's alone. */
export const NOT_FOR_THE_BROWSER: Readonly<Record<string, string>> = {
    record_invoice_mail_attempt: 'Follows a mail this computer sent; the browser sends none.',
    record_invoice_sent: 'Follows a mail this computer sent; the browser sends none.',
    setup_mailbox: 'It names the server that gets the mailbox password kept on this computer.',
};

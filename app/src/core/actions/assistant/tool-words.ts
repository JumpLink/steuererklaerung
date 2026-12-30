/**
 * What the assistant is about to do, in the words of this app: the title over a question in the chat, over a
 * request for approval, and on the line a finished step leaves in the conversation. Without this a person reads
 * `steuererklaerung.set_payment_status` and has to guess.
 *
 * Every tool that CHANGES something has a sentence of its own; a test compares this list with the tools the server
 * offers, so a new write cannot arrive without one. A tool that only reads is never asked about and gets a phrase
 * by its subject.
 *
 * Plain data and plain functions: no `@lotsman/*` import, so this file is not an AI site for `check:ai`.
 */

import { _ } from '../../lib/i18n.ts';
import { MCP_SERVER_NAME } from '../../config/mcp-server-name.ts';

/** The sentences, looked up when they are shown: at module level the catalogue is not bound yet. */
function writeWords(): Readonly<Record<string, string>> {
    return {
        // Asked in the app itself, at every level but "Never ask".
        cancel_outgoing_invoice: _('Cancel an invoice'),
        cancel_qonto_invoice: _('Cancel an invoice at Qonto'),
        delete_receipt: _('Delete a receipt'),
        finalize_outgoing_invoice: _('Finalize an invoice'),
        finalize_qonto_invoice: _('Finalize an invoice at Qonto'),
        lock_period: _('Lock a period'),
        merge_duplicate_invoices: _('Merge duplicate invoices'),
        send_qonto_invoice: _('Send an invoice through Qonto'),
        send_recurring_invoice_email: _('Send a recurring invoice by email'),
        write_deadlines_ics: _('Save the deadlines as a calendar file'),
        write_recurring_invoices_ics: _('Save the recurring invoices as a calendar file'),
        write_revenue_listing: _('Save the revenue listing as a file'),
        request_bank_fetch: _('Ask you to fetch data from the bank'),
        request_submission: _('Ask you to submit a tax return'),

        // Documents and receipts.
        add_document_rule: _('Add a rule for documents'),
        apply_document_metadata: _('Change the details of a document'),
        auto_link_offene_belege: _('Link open receipts to their bookings'),
        classify_documents: _('Set the type of documents with AI'),
        confirm_beleg_decision: _('Confirm a receipt'),
        create_paperless_correspondent: _('Add a correspondent to Paperless'),
        extract_incoming_invoice_fields: _('Read the details of an incoming invoice with AI'),
        extract_outgoing_invoice_fields: _('Read the details of an outgoing invoice with AI'),
        import_amazon_receipts: _('Import receipts from Amazon'),
        link_document_to_transaction: _('Link a document to a booking'),
        link_documents: _('Link two documents'),
        mail_fetch: _('Fetch receipts from the mailbox'),
        match_document_to_store_transaction: _('Find the booking for a document and link them'),
        match_qonto_paperless: _('Match bookings at Qonto with documents'),
        match_transaction_to_document: _('Find the document for a booking and link them'),
        push_document_to_qonto: _('Attach a document to a booking at Qonto'),
        reconcile_store_batch: _('Link documents to their bookings'),
        remember_document_rule_from_document: _('Make a rule from a document'),
        remove_document_rule: _('Remove a rule for documents'),
        review_document_metadata: _('Correct the details of documents with AI'),
        save_document_rules: _('Save the rules for documents'),
        setup_paperless_fields: _('Set up the fields this app needs in Paperless'),
        store_receipt: _('File a receipt'),
        trash_paperless_document: _('Move a document to the trash in Paperless'),
        undo_beleg_confirmation: _('Take back the confirmation of a receipt'),
        undo_document_rule: _('Take back a rule for documents'),
        unlink_document_from_transaction: _('Remove the link between a document and a booking'),
        update_paperless_document: _('Change a document in Paperless'),
        update_receipt_metadata: _('Change the details of a receipt'),
        upload_paperless_document: _('Upload a document to Paperless'),

        // Bookings, accounts and bank data.
        apply_fints_statements: _('File missing bank statements'),
        apply_reconcile_open_items: _('Mark open invoices as paid from the bank bookings'),
        assign_account: _('Assign an account'),
        confirm_classification: _('Confirm the category of a booking'),
        decide_duplicate_payment: _('Decide about a possible double payment'),
        decide_recurring_cost: _('Decide about a recurring cost'),
        import_account_file: _('Import an account statement file'),
        import_bmf_rates: _('Import the official exchange rates'),
        ledger_import: _('Import the bookings into the ledger'),
        ledger_init: _('Set up the ledger'),
        link_refund: _('Link a refund to its payment'),
        record_classification_decision: _('Set the category of a booking'),
        record_classification_decision_with_log: _('Set the category of a booking'),
        reject_refund_candidate: _('Reject a possible refund'),
        remember_rule: _('Remember a rule for categories'),
        remove_classification_decision: _('Take back the category of a booking'),
        remove_connection: _('Remove the stored data of a bank account'),
        resolve_refund: _('Settle a refund'),
        save_aufwand_regeln: _('Save the rules for expenses'),
        save_needle_list: _('Save the terms that recognize your own bookings'),
        save_split: _('Split a booking'),
        sync_transactions: _('Fetch new bookings'),
        unassign_split: _('Remove the split of a booking'),
        undo_import_batch: _('Undo an import'),

        // Invoices, contacts and contracts.
        archive_contract: _('Archive a contract'),
        create_invoice_from_time: _('Create an invoice from recorded time'),
        create_outgoing_invoice_draft: _('Create a draft invoice'),
        create_recurring_invoice_draft: _('Create a draft of a recurring invoice'),
        decide_contract_transaction: _('Decide whether a booking belongs to a contract'),
        delete_outgoing_invoice_draft: _('Delete a draft invoice'),
        download_inwx_invoices: _('Download invoices from INWX'),
        draft_reminder: _('Write a draft payment reminder'),
        import_contacts: _('Import contacts'),
        import_inwx_invoices: _('Import invoices from INWX'),
        link_contract_document: _('Link a document to a contract'),
        mark_outgoing_invoice_paid: _('Mark an invoice as paid'),
        mark_reminder_sent: _('Mark a payment reminder as sent'),
        notify_recurring_invoices: _('Show a notification about due recurring invoices'),
        outgoing_invoice_pdf: _('Save an invoice as PDF'),
        outgoing_invoice_xml: _('Save an invoice as an electronic invoice'),
        reconcile_recurring_invoices: _('Bring the recurring invoices up to date'),
        record_invoice_mail_attempt: _('Note that an invoice was emailed'),
        record_invoice_sent: _('Note that an invoice was sent'),
        remove_contact: _('Remove a contact'),
        save_contact: _('Save a contact'),
        save_contract: _('Save a contract'),
        save_outgoing_invoice_draft: _('Save a draft invoice'),
        save_schedule: _('Save a recurring invoice'),
        set_payment_status: _('Change whether an invoice is paid'),
        update_inwx_invoices: _('Update the invoices from INWX'),
        update_qonto_invoice: _('Change an invoice at Qonto'),

        // Projects and time.
        add_project: _('Add a project'),
        add_time_entry: _('Add a time entry'),
        assign_project: _('Assign something to a project'),
        assign_time_project: _('Assign time to a project'),
        clear_invoice_project: _('Remove an invoice from its project'),
        import_time_csv: _('Import time entries'),
        remember_project_rule: _('Remember a rule for projects'),
        remove_project: _('Remove a project'),
        remove_project_rule: _('Remove a rule for projects'),
        remove_time_entry: _('Remove a time entry'),
        set_invoice_project: _('Assign an invoice to a project'),
        set_project_assignment: _('Change what belongs to a project'),
        set_schedule_project: _('Assign a recurring invoice to a project'),
        start_tracking: _('Start recording time'),
        stop_tracking: _('Stop recording time'),
        unassign_project: _('Remove something from a project'),
        update_project: _('Change a project'),
        update_time_entry: _('Change a time entry'),

        // Tax returns and the data they are made of. None of these sends anything to the tax office.
        apply_proposal: _('Enter your answers in the tax return'),
        attach_filing_document: _('Attach a document to a tax return'),
        aufgabebilanz_export: _('Save the closing balance sheet as a file'),
        create_filing_snapshot: _('Keep the current figures of a tax return'),
        detach_filing_document: _('Remove a document from a tax return'),
        est_intake_entlastung: _('Enter the relief for single parents'),
        est_intake_haushalt: _('Enter the household of a child'),
        est_intake_kinderbetreuung: _('Enter childcare costs'),
        est_intake_lohnersatz: _('Enter parental, unemployment or sickness benefits'),
        import_filing_protocols: _('Import the records of submitted tax returns'),
        mark_hint_done: _('Mark a hint as done'),
        notify_deadlines: _('Show a notification about deadlines'),
        record_filing: _('Note a submitted tax return'),
        record_filing_event: _('Note a letter or event for a tax return'),
        record_web_filing: _('Note a tax return submitted on the ELSTER website'),
        record_zve: _('Enter the taxable income from a tax assessment'),
        remove_filing: _('Remove a tax return from the list'),
        remove_filing_event: _('Remove a letter or event of a tax return'),
        remove_kind: _('Remove a child from the tax return'),
        remove_tax_office_message: _('Discard a draft to the tax office'),
        remove_zve: _('Remove a taxable income'),
        revoke_signoff: _('Take back the release of a tax return'),
        save_elster_betrieb: _('Change the tax data of a business'),
        save_elster_flags: _('Change the options of the tax returns'),
        save_elster_submitter: _('Change who submits the tax returns'),
        save_elster_tax_number: _('Change a tax number'),
        save_elster_uste: _('Change the data for the VAT return'),
        save_est_jahr: _('Change the income tax data of a year'),
        save_est_person: _('Change the personal data for the income tax'),
        update_filing_event: _('Change a letter or event of a tax return'),
        upsert_kind: _('Save a child for the tax return'),
        validate_filing_snapshot: _('Check a tax return on this device'),
        write_filing_xml: _('Save a tax return as a file'),
        write_pruefblatt: _('Save the check sheet of a tax return'),
        write_tax_office_message: _('Write a draft to the tax office'),

        // The app itself.
        claim_support_prompt: _('Note that the support message was shown'),
        create_backup: _('Make a backup'),
        remove_entity: _('Remove a business or person'),
        remove_mailbox: _('Remove a mailbox'),
        save_entity_country: _('Change the country of a business or person'),
        seed_demo: _('Set up the demo data'),
        setup_mailbox: _('Set up a mailbox'),
        update_entity: _('Change a business or person'),
    };
}

/** What a tool that only reads looks at, by the subject in its name. The first match wins. */
function readWords(name: string): string {
    if (name === 'open_tools') return _('Look for a suitable function');
    if (/contract/.test(name)) return _('Look at the contracts');
    if (/project|time/.test(name)) return _('Look at projects and time');
    if (/deadline|open_tax_payment/.test(name)) return _('Look at the deadlines');
    if (/contact|client/.test(name)) return _('Look at the contacts');
    if (/invoice|receivable|open_item|recurring_schedule/.test(name)) return _('Look at the invoices');
    if (/paperless|dms|document|receipt|store_reconciliation/.test(name)) return _('Look at the documents');
    if (/_xml$|report|filing|eric$|zve|signoff|period|assessment|tax|submit|cross_check|explain/.test(name))
        return _('Look at the tax figures');
    if (/transaction|qonto|fints|camt|bank|booking|payment|refund|split|recurring_cost|import|ledger/.test(name))
        return _('Look at the bookings');
    if (/financing|funds|household/.test(name)) return _('Look at the money available');
    return _('Look something up in the app');
}

/**
 * The bare name of one of this app's tools, however the agent writes it: `steuererklaerung.x`,
 * `steuererklaerung_x`, `mcp__steuererklaerung__x`. `null`: not a name with this app's prefix.
 */
export function ownToolName(name: string): string | null {
    const key = name.trim().toLowerCase();
    for (const prefix of [`mcp__${MCP_SERVER_NAME}__`, `${MCP_SERVER_NAME}.`, `${MCP_SERVER_NAME}_`]) {
        if (key.startsWith(prefix)) return key.slice(prefix.length);
    }
    return null;
}

/** The sentence for a write tool by its bare name, or `null`: this app has no such write. */
export function wordsForWrite(tool: string): string | null {
    const words = writeWords();
    return Object.hasOwn(words, tool) ? (words[tool] ?? null) : null;
}

/** The names this file has a sentence for; for the test that compares them with the server's tools. */
export function toolsWithWords(): string[] {
    return Object.keys(writeWords());
}

/** The parts of lotsman's `ToolCallView` this reads. */
export interface ToolCallWords {
    readonly kind?: string;
    readonly title?: string;
    readonly mcp?: readonly { readonly server: string; readonly tool: string }[];
}

/**
 * The `toolPresenter` of the chat. `null` leaves the line to lotsman: for a call that is not this app's, for one
 * step that calls several of its tools, and for a write without words, whose real name says more than a guess.
 */
export function assistantToolWords(call: ToolCallWords): { title: string } | null {
    const [first, ...more] = call.mcp ?? [];
    let tool: string | null;
    if (first === undefined) tool = ownToolName(call.title ?? '');
    else tool = more.length === 0 && first.server === MCP_SERVER_NAME ? (ownToolName(first.tool) ?? first.tool) : null;
    if (tool === null) return null;
    const write = wordsForWrite(tool);
    if (write !== null) return { title: write };
    return call.kind === undefined || call.kind === 'read' || READ_NAME.test(tool) ? { title: readWords(tool) } : null;
}

/** How a tool that only reads starts or ends; the names are the server's own, so this is a wording rule, no guard. */
const READ_NAME =
    /^(get|list|read|show|search|find|check|compute|calculate|query|match|plan|suggest|explain|preview|propose|summarize|validate|generate|build|financing|current|camt|qonto_export|ledger_status|tax_return_plan|open_tools$)|_report$/;

/** Characters that show nothing or reorder the text around them. The line breaks are the layout's own. */
const HIDDEN_CHARACTERS = /(?!\n)[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * The arguments of a request as the person reads them before deciding: complete, and with every
 * hidden character spelled out. Never shorten it. An approval covers what runs, so a cut text would
 * let an agent place what it wants to hide behind the cut.
 */
export function approvalArgsText(args: unknown): string {
    return JSON.stringify(args ?? {}, null, 2).replace(
        HIDDEN_CHARACTERS,
        (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`,
    );
}

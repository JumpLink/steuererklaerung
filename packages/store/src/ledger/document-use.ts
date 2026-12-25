/**
 * What still needs a DMS document, across every table that points at one. The refs carry no foreign
 * key (the document may live in Paperless), so deleting a document has to ask here first.
 */

import type { LedgerDatabase } from './db.ts';

export type DocumentUse = 'invoice' | 'filing' | 'contract' | 'assessment' | 'booking';

const REF_TABLES: readonly (readonly [DocumentUse, string])[] = [
    ['filing', 'filing_documents'],
    ['filing', 'filing_events'],
    ['contract', 'contract_documents'],
    ['assessment', 'tax_assessments'],
];

/** The first use of document `id`, or null when nothing points at it. */
export function documentUse(db: LedgerDatabase, dms: 'builtin' | 'paperless', id: string): DocumentUse | null {
    const invoice = db
        .prepare('SELECT 1 FROM invoices WHERE dms = ? AND (pdf_document_id = ? OR xml_document_id = ?) LIMIT 1')
        .get(dms, id, id);
    if (invoice) return 'invoice';
    const ref = dms === 'paperless' ? `paperless:${id}` : id;
    for (const [use, table] of REF_TABLES) {
        if (db.prepare(`SELECT 1 FROM ${table} WHERE document_ref = ? LIMIT 1`).get(ref)) return use;
    }
    if (dms === 'builtin') return null;
    // Both columns hold Paperless ids only: a decision and a refund name the receipt they were read from.
    const decision = db.prepare('SELECT 1 FROM classifications WHERE document_id = ? LIMIT 1').get(Number(id));
    const refund = db.prepare('SELECT 1 FROM refund_links WHERE original_document_id = ? LIMIT 1').get(Number(id));
    return decision || refund ? 'booking' : null;
}

/**
 * The built-in, dependency-free DMS: receipt files on disk + metadata in the SQLite
 * ledger (schema v2). This is the **default** back-end (no Paperless, no Docker) and the
 * native-GNOME-app target. Files are content-addressed (sha256) under
 * `<store>/documents/<entityId>/<sha[0:2]>/<sha>.<ext>`; metadata, the tx-links and the
 * OCR text live in the `documents` / `document_links` / `document_ocr` tables.
 *
 * A file can belong to several entities. It then lies on disk once (in the folder of the entity that
 * stored it first), and each entity has its own row with its own metadata and links. Removing takes
 * one row away; the file and its text go with the last one.
 *
 * Metadata (incl. the OCR full text) is filled by the AI — see src/dms/extract.ts — so
 * there is no local OCR dependency. Linking a receipt to a booked transaction is gated by
 * the GoBD period lock, derived from the transaction's own account/year.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import {
    assertStoreWritable,
    getStoreDir,
    entityForAccountKey,
    getPeriodStatus,
    searchTransactions,
    withFileLock,
    withLedger,
    withTransaction,
    type LedgerDatabase,
} from '@steuererklaerung/store';
import type {
    DmsProvider,
    DmsDocument,
    DmsIngestInput,
    DmsFile,
    DmsOcrSource,
    DmsOrigin,
    DmsRuleOrigin,
    DmsRuleField,
    DmsVocabularyEntry,
    DmsVocabularyKind,
} from './types.ts';
import { renderPdfThumbnail } from './pdf-thumb.ts';

/** Directory holding every built-in DMS file (per entity), under the gitignored store. */
function documentsRoot(): string {
    return join(getStoreDir(), 'documents');
}

/**
 * One program at a time adds or removes files: between "nobody has it" and deleting it, another one must
 * not take the file for its own entity.
 */
function withDocumentFiles<T>(fn: () => T): T {
    return withFileLock(documentsRoot(), fn);
}

/** Sanitised file extension from the filename, else derived from the MIME type. */
function extOf(filename: string, mimeType?: string): string {
    const m = /\.([a-zA-Z0-9]{1,8})$/.exec(filename);
    if (m) return m[1].toLowerCase();
    if (mimeType === 'application/pdf') return 'pdf';
    if (mimeType === 'image/png') return 'png';
    if (mimeType === 'image/jpeg') return 'jpg';
    return 'bin';
}

interface DocRow {
    id: string;
    entity_id: string;
    title: string | null;
    correspondent: string | null;
    document_type: string | null;
    direction: string | null;
    created: string | null;
    added: string | null;
    filename: string | null;
    mime_type: string | null;
    invoice_number: string | null;
    net: number | null;
    gross: number | null;
    vat: number | null;
    tags: string | null;
    tx_ids: string | null;
    also_in: string | null;
    ocr_text: string | null;
    ocr_source: string | null;
    invoice_kind: string | null;
    invoice_kind_reason: string | null;
    category: string | null;
    rule_origin: string | null;
    origin: string | null;
    note: string | null;
    payment_status: string | null;
    due_date: string | null;
    amount_to_pay: number | null;
}

const RULE_FIELDS: readonly DmsRuleField[] = ['correspondent', 'documentType', 'category', 'direction'];

function parseRuleOrigin(raw: string | null): DmsRuleOrigin | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as Partial<DmsRuleOrigin>;
        if (typeof v.id !== 'string' || typeof v.label !== 'string' || !Array.isArray(v.fields)) return null;
        const fields = v.fields.filter((f): f is DmsRuleField => RULE_FIELDS.includes(f as DmsRuleField));
        return fields.length > 0 ? { id: v.id, label: v.label, fields } : null;
    } catch {
        return null;
    }
}

function parseOrigin(raw: string | null): DmsOrigin | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as Partial<DmsOrigin>;
        return v.kind === 'mail' && typeof v.from === 'string' && typeof v.date === 'string'
            ? { kind: 'mail', from: v.from, date: v.date }
            : null;
    } catch {
        return null;
    }
}

function parseTags(raw: string | null): string[] {
    if (!raw) return [];
    try {
        const v = JSON.parse(raw);
        return Array.isArray(v) ? v.map(String) : [];
    } catch {
        return [];
    }
}

function ocrSourceOf(r: DocRow): DmsOcrSource | null {
    if (r.ocr_source === 'paperless' || r.ocr_source === 'scan') return r.ocr_source;
    return r.ocr_text ? 'ai' : null;
}

function rowToDoc(r: DocRow): DmsDocument {
    return {
        id: r.id,
        dms: 'builtin',
        title: r.title,
        correspondent: r.correspondent,
        documentType: r.document_type,
        direction: r.direction === 'incoming' || r.direction === 'outgoing' ? r.direction : null,
        created: r.created,
        added: r.added,
        tags: parseTags(r.tags),
        invoiceNumber: r.invoice_number,
        net: r.net,
        gross: r.gross,
        vat: r.vat,
        linkedTxIds: r.tx_ids ? r.tx_ids.split(',').filter(Boolean) : [],
        alsoIn: r.also_in ? r.also_in.split(',').sort() : [],
        mimeType: r.mime_type,
        pageCount: null,
        ocrText: r.ocr_text,
        ocrSource: ocrSourceOf(r),
        aiNote: r.note ?? null,
        paymentStatus: r.payment_status ?? null,
        dueDate: r.due_date ?? null,
        amountToPay: r.amount_to_pay ?? null,
        invoiceKind: r.invoice_kind === 'e-rechnung' || r.invoice_kind === 'sonstige-rechnung' ? r.invoice_kind : null,
        invoiceKindReason: r.invoice_kind_reason ?? null,
        category: r.category ?? null,
        ruleOrigin: parseRuleOrigin(r.rule_origin),
        origin: parseOrigin(r.origin),
    };
}

const SELECT_DOC = `SELECT d.*,
     (SELECT GROUP_CONCAT(tx_id) FROM document_links WHERE document_id = d.id AND entity_id = d.entity_id) AS tx_ids,
     (SELECT GROUP_CONCAT(entity_id) FROM documents WHERE id = d.id AND entity_id <> d.entity_id) AS also_in,
     ocr.text AS ocr_text, ocr.source AS ocr_source
   FROM documents d
   LEFT JOIN document_ocr ocr ON ocr.dms = 'builtin' AND ocr.doc_id = d.id`;

export class BuiltinDmsProvider implements DmsProvider {
    readonly kind = 'builtin' as const;

    constructor(private readonly entityId: string) {}

    /** Open + migrate + close the ledger DB around `fn` — or use the scope's db, if one is set. */
    private withDb<T>(fn: (db: LedgerDatabase) => T): T {
        return withLedger(fn);
    }

    async list(range: { from: string; to: string }): Promise<DmsDocument[]> {
        return this.withDb((db) => {
            const rows = db
                .prepare(
                    `${SELECT_DOC} WHERE d.entity_id = ? AND d.created IS NOT NULL AND d.created >= ? AND d.created <= ? ORDER BY d.created DESC`,
                )
                .all(this.entityId, range.from, range.to) as unknown as DocRow[];
            return rows.map(rowToDoc);
        });
    }

    async get(id: string): Promise<DmsDocument | null> {
        return this.withDb((db) => {
            const row = db.prepare(`${SELECT_DOC} WHERE d.id = ? AND d.entity_id = ?`).get(id, this.entityId) as
                | DocRow
                | undefined;
            return row ? rowToDoc(row) : null;
        });
    }

    /** Built-in inbox = documents no metadata has been written to yet (`ai_extracted_at` unset). */
    async listInbox(): Promise<DmsDocument[]> {
        return this.withDb((db) => {
            const rows = db
                .prepare(`${SELECT_DOC} WHERE d.entity_id = ? AND d.ai_extracted_at IS NULL ORDER BY d.added, d.id`)
                .all(this.entityId) as unknown as DocRow[];
            return rows.map(rowToDoc);
        });
    }

    async getText(id: string): Promise<string | null> {
        return (await this.get(id))?.ocrText ?? null;
    }

    /** The built-in DMS keeps no separate lists: the vocabulary is what documents already use (id = name). */
    async listVocabulary(kind: DmsVocabularyKind): Promise<DmsVocabularyEntry[]> {
        const rows = this.withDb(
            (db) =>
                db
                    .prepare(
                        'SELECT correspondent, document_type, tags FROM documents WHERE entity_id = ?',
                    )
                    .all(this.entityId) as unknown as Pick<DocRow, 'correspondent' | 'document_type' | 'tags'>[],
        );
        const names = new Set<string>();
        for (const r of rows) {
            if (kind === 'tag') parseTags(r.tags).forEach((t) => names.add(t));
            else {
                const v = kind === 'correspondent' ? r.correspondent : r.document_type;
                if (v) names.add(v);
            }
        }
        return [...names].sort().map((n) => ({ id: n, name: n }));
    }

    /** An entry exists once a document uses it, so creating one is just accepting the name. */
    async createVocabularyEntry(_kind: DmsVocabularyKind, name: string): Promise<DmsVocabularyEntry> {
        return { id: name, name };
    }

    /** setMetadata stamps `ai_extracted_at`, which is what leaves the inbox — nothing more to do. */
    async markReviewed(id: string): Promise<void> {
        if (!(await this.get(id))) throw new Error(`Dokument ${id} nicht gefunden.`);
    }

    async getFile(id: string): Promise<DmsFile | null> {
        const row = this.withDb(
            (db) =>
                db
                    .prepare('SELECT file_path, mime_type FROM documents WHERE id = ? AND entity_id = ?')
                    .get(id, this.entityId) as { file_path: string; mime_type: string | null } | undefined,
        );
        if (!row || !existsSync(row.file_path)) return null;
        return {
            bytes: readFileSync(row.file_path),
            mimeType: row.mime_type ?? 'application/octet-stream',
        };
    }

    /** Card preview: an image is its own thumbnail; a PDF's first page is rasterized (GJS/Poppler). */
    async getThumbnail(id: string): Promise<DmsFile | null> {
        const f = await this.getFile(id);
        if (!f) return null;
        if (f.mimeType.startsWith('image/')) return f;
        if (f.mimeType === 'application/pdf') {
            const png = renderPdfThumbnail(f.bytes);
            return png ? { bytes: png, mimeType: 'image/png' } : null;
        }
        return null;
    }

    async store(input: {
        bytes: Uint8Array;
        filename: string;
        mimeType?: string;
        created?: string;
        origin?: DmsOrigin;
    }): Promise<DmsDocument> {
        assertStoreWritable(); // before the file: a refused row would leave it behind
        const bytes = input.bytes instanceof Buffer ? input.bytes : Buffer.from(input.bytes);
        const sha = createHash('sha256').update(bytes).digest('hex');
        const today = new Date().toISOString().slice(0, 10);
        const created = input.created ?? today; // land an un-analyzed upload in the viewed year
        const at = new Date().toISOString();
        withDocumentFiles(() => {
            const filePath =
                this.sharedPath(sha) ??
                join(documentsRoot(), this.entityId, sha.slice(0, 2), `${sha}.${extOf(input.filename, input.mimeType)}`);
            mkdirSync(dirname(filePath), { recursive: true });
            writeFileSync(filePath, bytes);
            this.withDb((db) => {
                // Content-addressed: re-uploading the same bytes updates the same row (natural dedup).
                db.prepare(
                    `INSERT INTO documents (id, entity_id, title, created, added, filename, mime_type, size_bytes, file_path, created_by, origin)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(id, entity_id) DO UPDATE SET filename = excluded.filename, mime_type = excluded.mime_type,
                       size_bytes = excluded.size_bytes, file_path = excluded.file_path`,
                ).run(
                    sha,
                    this.entityId,
                    input.filename,
                    created,
                    today,
                    input.filename,
                    input.mimeType ?? null,
                    bytes.length,
                    filePath,
                    input.origin ? input.origin.kind : 'web-upload',
                    input.origin ? JSON.stringify(input.origin) : null,
                );
                // An entity whose file was missing gets it back.
                db.prepare('UPDATE documents SET file_path = ? WHERE id = ? AND file_path <> ?').run(filePath, sha, filePath);
                db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                    at,
                    'dms_store',
                    JSON.stringify({ entity: this.entityId, id: sha, filename: input.filename }),
                );
            });
        });
        const doc = await this.get(sha);
        if (!doc) throw new Error('Dokument konnte nach dem Speichern nicht gelesen werden.');
        return doc;
    }

    /** Where the file lies already, stored by this or another entity. */
    private sharedPath(sha: string): string | undefined {
        const rows = this.withDb((db) => db.prepare('SELECT file_path FROM documents WHERE id = ?').all(sha)) as unknown as {
            file_path: string;
        }[];
        const root = `${documentsRoot()}${sep}`;
        return rows.map((r) => r.file_path).find((path) => path.startsWith(root) && existsSync(path));
    }

    async ingest(input: DmsIngestInput): Promise<{ document: DmsDocument; created: boolean }> {
        const bytes = input.bytes instanceof Buffer ? input.bytes : Buffer.from(input.bytes);
        const known = await this.get(createHash('sha256').update(bytes).digest('hex'));
        if (known) return { document: known, created: false };
        const stored = await this.store({
            bytes,
            filename: input.filename,
            mimeType: input.mimeType,
            created: input.created,
        });
        await this.setMetadata(stored.id, {
            title: input.title,
            documentType: input.documentType,
            correspondent: input.correspondent,
            tags: input.tags,
        });
        const document = await this.get(stored.id);
        if (!document) throw new Error('Dokument konnte nach dem Speichern nicht gelesen werden.');
        return { document, created: true };
    }

    async listByDocumentType(documentType: string): Promise<DmsDocument[]> {
        const all = await this.list({ from: '1970-01-01', to: '9999-12-31' });
        return all.filter((d) => d.documentType === documentType);
    }

    async setMetadata(id: string, meta: Partial<DmsDocument>): Promise<void> {
        this.withDb((db) => {
            const exists = db.prepare('SELECT 1 FROM documents WHERE id = ? AND entity_id = ?').get(id, this.entityId);
            if (!exists) throw new Error(`Dokument ${id} nicht gefunden.`);
            const sets: string[] = [];
            const vals: (string | number | null)[] = [];
            const set = (col: string, val: string | number | null | undefined) => {
                if (val !== undefined) {
                    sets.push(`${col} = ?`);
                    vals.push(val);
                }
            };
            set('title', meta.title);
            set('correspondent', meta.correspondent);
            set('document_type', meta.documentType);
            set('direction', meta.direction);
            set('created', meta.created);
            set('invoice_number', meta.invoiceNumber);
            set('net', meta.net);
            set('gross', meta.gross);
            set('vat', meta.vat);
            set('invoice_kind', meta.invoiceKind);
            set('invoice_kind_reason', meta.invoiceKindReason);
            set('category', meta.category);
            set('note', meta.aiNote);
            set('payment_status', meta.paymentStatus);
            set('due_date', meta.dueDate);
            set('amount_to_pay', meta.amountToPay);
            // undefined = leave, null = clear (a manual edit took the last field back), else the origin as JSON
            set(
                'rule_origin',
                meta.ruleOrigin === undefined ? undefined : meta.ruleOrigin ? JSON.stringify(meta.ruleOrigin) : null,
            );
            if (meta.tags !== undefined) set('tags', JSON.stringify(meta.tags));
            if (sets.length) {
                sets.push('ai_extracted_at = ?');
                vals.push(new Date().toISOString());
                vals.push(id, this.entityId);
                db.prepare(`UPDATE documents SET ${sets.join(', ')} WHERE id = ? AND entity_id = ?`).run(...vals);
            }
            // OCR full text is stored DMS-agnostically (built-in here) so the search can use it.
            if (meta.ocrText != null) {
                db.prepare(
                    `INSERT INTO document_ocr (dms, doc_id, text, source, at) VALUES ('builtin', ?, ?, ?, ?)
                     ON CONFLICT(dms, doc_id) DO UPDATE SET text = excluded.text, source = excluded.source, at = excluded.at`,
                ).run(id, meta.ocrText, meta.ocrSource ?? 'ai', new Date().toISOString());
            }
        });
    }

    async link(id: string, txId: string): Promise<void> {
        // GoBD: a receipt may not be tied to a booking in a festgeschriebene (locked) period.
        const tx = searchTransactions({}).transactions.find((t) => t.id === txId);
        this.withDb((db) => {
            if (tx) {
                const ledgerEntity = entityForAccountKey(tx.accountKey);
                const year = Number(tx.bookingDate.slice(0, 4));
                if (ledgerEntity && Number.isFinite(year) && getPeriodStatus(db, ledgerEntity, year) === 'locked')
                    throw new Error(
                        `Periode ${year} der Entität "${ledgerEntity}" ist festgeschrieben (GoBD) — Verknüpfen gesperrt.`,
                    );
            }
            const exists = db.prepare('SELECT 1 FROM documents WHERE id = ? AND entity_id = ?').get(id, this.entityId);
            if (!exists) throw new Error(`Dokument ${id} nicht gefunden.`);
            db.prepare('INSERT OR IGNORE INTO document_links (document_id, entity_id, tx_id) VALUES (?, ?, ?)').run(id, this.entityId, txId);
            db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                new Date().toISOString(),
                'dms_link',
                JSON.stringify({ entity: this.entityId, id, txId }),
            );
        });
    }

    async unlink(id: string, txId: string): Promise<void> {
        // GoBD: like link() — a locked period's receipt assignment may not be altered.
        const tx = searchTransactions({}).transactions.find((t) => t.id === txId);
        this.withDb((db) => {
            if (tx) {
                const ledgerEntity = entityForAccountKey(tx.accountKey);
                const year = Number(tx.bookingDate.slice(0, 4));
                if (ledgerEntity && Number.isFinite(year) && getPeriodStatus(db, ledgerEntity, year) === 'locked')
                    throw new Error(
                        `Periode ${year} der Entität "${ledgerEntity}" ist festgeschrieben (GoBD) — Entknüpfen gesperrt.`,
                    );
            }
            const exists = db.prepare('SELECT 1 FROM documents WHERE id = ? AND entity_id = ?').get(id, this.entityId);
            if (!exists) throw new Error(`Dokument ${id} nicht gefunden.`);
            db.prepare('DELETE FROM document_links WHERE document_id = ? AND entity_id = ? AND tx_id = ?').run(id, this.entityId, txId);
            db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
                new Date().toISOString(),
                'dms_unlink',
                JSON.stringify({ entity: this.entityId, id, txId }),
            );
        });
    }

    /** Take a document out of this entity; the file goes for good when no other entity has it. */
    async remove(id: string): Promise<void> {
        withDocumentFiles(() => {
            const unused = this.withDb((db) => withTransaction(db, () => this.removeRow(db, id)));
            if (!unused || !existsSync(unused)) return;
            try {
                unlinkSync(unused);
            } catch {
                /* best-effort */
            }
        });
    }

    /** Delete this entity's row. Returns the path of the file when nobody has it any more. */
    private removeRow(db: LedgerDatabase, id: string): string | null {
        const row = db
            .prepare('SELECT file_path FROM documents WHERE id = ? AND entity_id = ?')
            .get(id, this.entityId) as { file_path: string } | undefined;
        if (!row) return null;
        db.prepare('DELETE FROM documents WHERE id = ? AND entity_id = ?').run(id, this.entityId);
        const kept = db.prepare('SELECT 1 FROM documents WHERE id = ? LIMIT 1').get(id) !== undefined;
        if (!kept) db.prepare("DELETE FROM document_ocr WHERE dms = 'builtin' AND doc_id = ?").run(id);
        db.prepare('INSERT INTO audit_log(at, action, detail) VALUES(?, ?, ?)').run(
            new Date().toISOString(),
            'dms_remove',
            JSON.stringify({ entity: this.entityId, id, fileKept: kept }),
        );
        return kept ? null : row.file_path;
    }
}

/**
 * The catalog actions of the parity gaps, slice 3b (ADR 0006 step 2d-3b).
 *
 * The slice before closed the gaps that live on the person's own disk. This one closes the gaps
 * that reach OUT: the mailbox, Paperless, INWX, Qonto, the transaction sync, the filing protocol
 * import and the Qonto⇄Paperless match.
 *
 * ## The same rules as every other slice
 *
 *   - Every action **calls the same core function the CLI calls**. Where the CLI had the logic to
 *     itself, it was moved into the core FIRST (a separate refactor commit) — the auto match of
 *     `match_qonto_paperless` is the one case here.
 *   - A write is a **command**: it gets an id, an envelope and a journal row. A read is not.
 *   - Every input field carries a `.describe()`.
 *   - The action names its **group**, so its generated tool lands in the domain it serves.
 *
 * ## The three decisions this slice had to make
 *
 * **A credential is never an input.** The mailbox password, the INWX credentials and the Qonto
 * credentials live in the keyring or in the environment. An action that took them as a field would
 * be a credential's path through an agent — the value would end up in the model provider's
 * request. So the mailbox setup stores the server, the folder and the filters and says whether a
 * password is stored; the INWX actions read the environment; the Qonto actions read the store.
 *
 * **A write that goes OUTWARD asks first.** Two actions here reach a person who is not the one
 * who gave the order: `qonto_send_invoice` mails a customer, and the duplicate merge moves
 * documents to the trash. Both wait for the person's approval (ADR 0008's middle tier), so the
 * call queues instead of acting.
 *
 * **A source that needs the person is reported, not waited for.** `sync_transactions` pulls from
 * Qonto (unattended) and from FinTS (which may want a TAN). An agent cannot answer a TAN prompt,
 * so the FinTS accounts are NOT synced: they are reported as `needsPerson`. The agent never waits
 * for a prompt it cannot answer. On the CLI the terminal asks, so there they are synced as well.
 *
 * ## The files
 *
 * A file-producing action takes an `outputPath` and returns the path, its size and a one-line
 * summary — never the file's body. Without an `outputPath` the file goes into the workspace's
 * export directory.
 */

import { mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { defaultDataDir } from '../../paths.ts';
import { loadManifest } from '../../config/manifest.ts';
import { defaultEntityFor } from '../../config/entities.ts';
import { loadPaperlessConfig } from '../../config/accessors.ts';
import { loadMailEingang, saveMailEingang } from '../../config/accessors.ts';
import { loadFinTSConfig } from '../../config/index.ts';
import {
    clearMailEingangPassword,
    hasStoredMailEingangPassword,
    lookupMailEingangPassword,
} from '../../mail/mail-eingang-secret.ts';
import { mailEingangStatus } from '../../actions/mail-eingang.ts';
import {
    paperlessDocumentTypes,
    paperlessDocumentTypesAll,
    paperlessTags,
    paperlessTagsAll,
} from '../../actions/paperless/read.ts';
import { setupPaperlessFields } from '../../actions/paperless/setup.ts';
import { extractInvoiceFields } from '../../actions/paperless/extract-invoice.ts';
import { findAndMergeDuplicates } from '../../actions/paperless/find-duplicates.ts';
import { importAmazonReceipts } from '../../actions/paperless/import-amazon-receipts.ts';
import { createInwxProvider } from '../../actions/invoices/inwx-provider.ts';
import { downloadProviderInvoices } from '../../actions/invoices/download.ts';
import { importProviderInvoices } from '../../actions/invoices/import.ts';
import { listProviderInvoices } from '../../actions/invoices/list.ts';
import { updateProviderInvoices } from '../../actions/invoices/update.ts';
import { qontoSendInvoice, qontoUpdateInvoice } from '../../actions/qonto.ts';
import type { CreateClientBody, InvoiceSpec } from '../../clients/qonto/index.ts';
import * as s from './schemas.ts';
import { syncTransactions } from '../../actions/transactions.ts';
import { importProtokolle } from '../../actions/filing-import.ts';
import { matchQontoPaperless } from '../../actions/sync/match-qonto-paperless.ts';
import { runAutoMatch } from '../../actions/sync/auto-match.ts';
import { defineCatalogAction } from './group.ts';

// ── The helpers ─────────────────────────────────────────────────────────────────────────────────

/**
 * Where a derived file goes when the caller names no path: the workspace's **export directory**.
 *
 * `<dataDir>/exports/` — the data directory is the app's own, so the file lands beside the ledger
 * it was derived from and never in the user's documents folder. The directory is created on demand.
 */
export function exportDir(): string {
    return `${defaultDataDir()}/exports`;
}

/** The size of a written file, in bytes — the answer says how big the file is without carrying it. */
function fileSize(path: string): number {
    try {
        return statSync(path).size;
    } catch {
        return 0;
    }
}

/** A one-line summary of what was written — the agent's proof that the write happened. */
function summarize(label: string, path: string, size: number, extra?: string): string {
    const kb = size >= 1024 ? `${(size / 1024).toFixed(1)} kB` : `${size} B`;
    return extra ? `${label} → ${path} (${kb}) — ${extra}` : `${label} → ${path} (${kb})`;
}

/**
 * The entity an action acts on when the caller named none: the manifest's default entity.
 *
 * Failing loudly when the manifest has none is better than writing into the wrong entity's
 * mailbox.
 */
function defaultEntityId(): string {
    const manifest = loadManifest();
    const entity = defaultEntityFor(manifest);
    if (!entity) throw new Error('The manifest has no entity to act on.');
    return entity.id;
}

/**
 * The names of the configured FinTS accounts — the ones a TAN could be needed for.
 *
 * A manifest without a FinTS section simply has none: the sync then has nothing to skip.
 */
function fintsAccountNames(only?: string): string[] {
    try {
        const names = loadFinTSConfig().accounts.map((a) => a.name);
        return only ? names.filter((name) => name === only) : names;
    } catch {
        return [];
    }
}

/** The output directory of a file-producing action: the caller's path, else the export directory. */
function outputDirFor(outputPath: string | undefined): string {
    const dir = outputPath ? join(outputPath, '..') : exportDir();
    mkdirSync(dir, { recursive: true });
    return dir;
}

// ── The actions ─────────────────────────────────────────────────────────────────────────────────

/**
 * The catalog actions of the parity gaps, slice 3b.
 *
 * They are returned as a list, not registered one by one: the catalog's own index registers them,
 * so the names live in one place and the definitions stay together.
 */
export function listGapActions3b() {
    return Object.values(GAP_ACTIONS_3B);
}

const GAP_ACTIONS_3B = {
    // ── The mailbox ────────────────────────────────────────────────────────────────────────────

    /**
     * Store the mailbox setup of an entity: the IMAP server, the folder and the sender filter.
     *
     * Only the given fields change; the rest of the setup stays as it was.
     *
     * The password is NOT part of the input: it lives in the OS keyring and the person enters it
     * in the app. The answer says whether one is stored — it never carries the password itself.
     */
    setup_mailbox: defineCatalogAction({
        group: 'workspace',
        name: 'setup_mailbox',
        description:
            'Store the mailbox setup of an entity: the IMAP server, the port, the security mode, the folder, the sender filter and whether to fetch at start-up. Only the fields you name change; the rest of the setup stays as it was. The password is NEVER an input — it lives in the OS keyring and the person enters it in the app; the answer says only whether one is stored. Writes the manifest only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .min(1)
                .optional()
                .describe('The entity (workspace) the mailbox belongs to. Omit for the default entity.'),
            host: z.string().min(1).optional().describe('The IMAP server host name.'),
            port: z.number().int().min(1).max(65535).optional().describe('The IMAP port. Default 993.'),
            security: z
                .enum(['tls', 'none'])
                .optional()
                .describe("The security mode: 'tls' (TLS from the first byte) or 'none' (loopback only)."),
            username: z.string().min(1).optional().describe('The login name of the mailbox.'),
            folder: z.string().min(1).optional().describe('The mailbox folder to read. Default INBOX.'),
            sender: z
                .string()
                .optional()
                .describe('Only messages whose From header contains this text are imported. Empty means all.'),
            onStart: z.boolean().optional().describe('Fetch once when the app starts.'),
        }),
        effects: 'local',
        run: (input, context) => {
            const entityId = input.entityId ?? defaultEntityId();
            const old = loadMailEingang(entityId);
            const host = input.host ?? old?.host;
            const username = input.username ?? old?.username;
            if (!host || !username) {
                throw new Error(
                    'The mailbox setup needs a server and a login name: pass host and username, or set them once.',
                );
            }
            const port = input.port ?? old?.port ?? 993;
            const security = input.security ?? old?.security ?? 'tls';
            // The stored password is keyed by the entity, not by the server. Pointing a mailbox
            // that has one at another server (or re-creating a removed setup) would hand the
            // person's password to that server on the next fetch — so the connection fields
            // change only while no password is stored, or stay exactly as they are. The person at
            // the terminal may change them: it is their password.
            const byPerson = context?.origin === 'cli';
            const sameConnection =
                old !== null &&
                old !== undefined &&
                host === old.host &&
                username === old.username &&
                port === (old.port ?? 993) &&
                security === (old.security ?? 'tls');
            if (!byPerson && !sameConnection && lookupMailEingangPassword(entityId) !== null) {
                throw new Error(
                    'A password is stored for this mailbox, so its server, port, security and login name are the person’s to change in the app. The folder, the sender filter and the start-up fetch may change.',
                );
            }
            // A blank sender filter means "all senders" — the CLI's own rule.
            const sender = input.sender !== undefined ? input.sender.trim() : (old?.sender ?? '');
            saveMailEingang(entityId, {
                host,
                username,
                port,
                security,
                folder: input.folder ?? old?.folder ?? 'INBOX',
                ...(sender ? { sender } : {}),
                ...(input.onStart !== undefined
                    ? { onStart: input.onStart }
                    : old?.onStart !== undefined
                      ? { onStart: old.onStart }
                      : {}),
            });
            return mailEingangStatus(entityId, hasStoredMailEingangPassword(entityId));
        },
    }),

    /**
     * Remove the mailbox setup of an entity. The stored password stays — it is the person's
     * credential and the CLI keeps it until `mail-passwort loeschen` says otherwise.
     */
    remove_mailbox: defineCatalogAction({
        group: 'workspace',
        name: 'remove_mailbox',
        description:
            'Remove the mailbox setup of an entity: the server, the folder and the filters are deleted from the manifest. The stored password stays in the keyring — the person removes it on their own. Writes the manifest only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .min(1)
                .optional()
                .describe('The entity (workspace) the mailbox belongs to. Omit for the default entity.'),
        }),
        effects: 'local',
        run: (input) => {
            const entityId = input.entityId ?? defaultEntityId();
            saveMailEingang(entityId, null);
            return { entityId, removed: true, passwordStillStored: hasStoredMailEingangPassword(entityId) };
        },
    }),

    /**
     * Delete the stored mailbox password from the OS keyring.
     *
     * This is the person's own credential: the keyring is their OS store and the entry belongs to
     * them. So the action is **person-only** — the person asks for it in the app, an agent may
     * not.
     */
    delete_mailbox_password: defineCatalogAction({
        group: 'workspace',
        name: 'delete_mailbox_password',
        description:
            "Delete the stored mailbox password of an entity from the OS keyring. The setup itself stays. Person-only: the keyring entry is the person's own credential, so they remove it themselves.",
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .min(1)
                .optional()
                .describe('The entity (workspace) the mailbox belongs to. Omit for the default entity.'),
        }),
        effects: 'local',
        personOnly: true,
        personOnlyReason:
            "The keyring entry is the person's own credential — only they may delete it from their OS store.",
        run: (input) => {
            const entityId = input.entityId ?? defaultEntityId();
            const had = hasStoredMailEingangPassword(entityId);
            clearMailEingangPassword(entityId);
            return { entityId, deleted: had, passwordStillStored: hasStoredMailEingangPassword(entityId) };
        },
    }),

    // ── The Paperless resources ───────────────────────────────────────────────────────────────

    /**
     * List the Paperless document types — the ids the sync config names.
     *
     * The correspondents and the custom fields are already catalog actions (see `reads-2.ts`).
     */
    list_paperless_document_types: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_document_types',
        description:
            'List the document types of the Paperless instance: their id and their name. Without a page the whole list comes back, across all pages. The sync config names the incoming and outgoing invoice types by id, so this is the lookup for them. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            pageSize: z.number().int().optional().describe('How many entries per page.'),
            page: z.number().int().optional().describe('Which page to read.'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            input.pageSize != null || input.page != null
                ? paperlessDocumentTypes({ page_size: input.pageSize, page: input.page })
                : paperlessDocumentTypesAll(),
    }),

    /**
     * List the Paperless tags.
     */
    list_paperless_tags: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_tags',
        description:
            'List the tags of the Paperless instance: their id and their name. Without a page the whole list comes back, across all pages. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            pageSize: z.number().int().optional().describe('How many entries per page.'),
            page: z.number().int().optional().describe('Which page to read.'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            input.pageSize != null || input.page != null
                ? paperlessTags({ page_size: input.pageSize ?? 25, page: input.page ?? 1 })
                : paperlessTagsAll(),
    }),

    /**
     * Create the document types, custom fields and tags the sync config still has at id 0, and
     * write the new ids back into the manifest.
     *
     * The CLI's `paperless setup-fields` calls the same `setupPaperlessFields`.
     */
    setup_paperless_fields: defineCatalogAction({
        group: 'paperless',
        name: 'setup_paperless_fields',
        description:
            'Create the document types, custom fields and tags the Paperless sync config still names with the id 0, and write the new ids back into the manifest. An id that is already set is left alone. Writes the Paperless instance and the manifest.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'external',
        run: async () => {
            const result = await setupPaperlessFields();
            return {
                updated: result.updated,
                lines: result.lines,
            };
        },
    }),

    /**
     * Extract the invoice fields of the incoming invoices with the LLM and write them into the
     * Paperless custom fields.
     *
     * The CLI's `paperless extract-invoice-fields-incoming` calls the same `extractInvoiceFields`.
     * The dry run says what would be written and writes nothing.
     */
    extract_incoming_invoice_fields: defineCatalogAction({
        group: 'paperless',
        name: 'extract_incoming_invoice_fields',
        description:
            'Extract the invoice fields of the incoming invoices — invoice number, dates, amounts, supplier — from their OCR text with the configured LLM, and write them into the Paperless custom fields. Only the documents without an invoice number are processed, unless force is set. With dryRun the fields are extracted and reported but nothing is written. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            force: z
                .boolean()
                .optional()
                .describe('Process every document and write even when the invoice number is already set.'),
            onlyMissing: z
                .boolean()
                .optional()
                .describe('Only the documents whose invoice number is not set yet. The default without force.'),
            dryRun: z.boolean().optional().describe('Extract and report the fields, but write nothing.'),
            from: z.string().optional().describe('Only the documents dated on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the documents dated on or before this date (YYYY-MM-DD).'),
        }),
        effects: 'external',
        run: async (input) => {
            const config = loadPaperlessConfig();
            const result = await extractInvoiceFields(config, config.document_type_ids.incoming_invoice, {
                onlyMissing: input.force ? false : (input.onlyMissing ?? true),
                dryRun: input.dryRun,
                from: input.from,
                to: input.to,
            });
            return {
                processed: result.processed,
                updated: result.updated,
                skipped: result.skipped,
                errors: result.errors,
            };
        },
    }),

    /**
     * Extract the invoice fields of the outgoing invoices with the LLM.
     */
    extract_outgoing_invoice_fields: defineCatalogAction({
        group: 'paperless',
        name: 'extract_outgoing_invoice_fields',
        description:
            'Extract the invoice fields of the outgoing invoices — invoice number, dates, amounts, customer — from their OCR text with the configured LLM, and write them into the Paperless custom fields. Only the documents without an invoice number are processed, unless force is set. With dryRun the fields are extracted and reported but nothing is written. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            force: z
                .boolean()
                .optional()
                .describe('Process every document and write even when the invoice number is already set.'),
            onlyMissing: z
                .boolean()
                .optional()
                .describe('Only the documents whose invoice number is not set yet. The default without force.'),
            dryRun: z.boolean().optional().describe('Extract and report the fields, but write nothing.'),
            from: z.string().optional().describe('Only the documents dated on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the documents dated on or before this date (YYYY-MM-DD).'),
        }),
        effects: 'external',
        run: async (input) => {
            const config = loadPaperlessConfig();
            const result = await extractInvoiceFields(config, config.document_type_ids.outgoing_invoice, {
                onlyMissing: input.force ? false : (input.onlyMissing ?? true),
                dryRun: input.dryRun,
                from: input.from,
                to: input.to,
            });
            return {
                processed: result.processed,
                updated: result.updated,
                skipped: result.skipped,
                errors: result.errors,
            };
        },
    }),

    /**
     * Find the duplicate incoming invoices and merge them into the primary.
     *
     * Merging **moves documents to the trash** — a document is gone from the DMS. So the call
     * waits for the person's approval (ADR 0008's middle tier). The dry run says which groups
     * would be merged and merges nothing.
     */
    merge_duplicate_invoices: defineCatalogAction({
        group: 'paperless',
        name: 'merge_duplicate_invoices',
        description:
            "Find the duplicate invoices of one kind (incoming or outgoing) — the same invoice number, gross amount and invoice date — merge their custom fields into the primary document and move the duplicates to the trash. Merging removes documents from the DMS, so the call waits for the person's approval before it runs. With dryRun the groups are listed and nothing is changed. Writes the Paperless instance.",
        schemaVersion: 1,
        input: z.object({
            direction: z
                .enum(['incoming', 'outgoing'])
                .describe("Which invoices to look at: 'incoming' (receipts) or 'outgoing' (invoices you sent)."),
            dryRun: z.boolean().optional().describe('List the duplicate groups without changing anything.'),
        }),
        effects: 'external',
        approval: true,
        approvalReason:
            'Merging the duplicates moves documents to the trash — the person decides whether the duplicates go.',
        run: async (input) => {
            const config = loadPaperlessConfig();
            const documentTypeId =
                input.direction === 'incoming'
                    ? config.document_type_ids.incoming_invoice
                    : config.document_type_ids.outgoing_invoice;
            const result = await findAndMergeDuplicates(config, documentTypeId, {
                dryRun: input.dryRun,
                // The agent may not ask; the approval already stands in for the person's nod.
                onGroupProcessed: async () => 'merge',
            });
            return {
                groupsFound: result.groupsFound,
                documentsMerged: result.documentsMerged,
                duplicatesTrashed: result.duplicatesTrashed,
                errors: result.errors,
            };
        },
    }),

    /**
     * Upload the Amazon receipt PDFs into Paperless, scoped business or private by the orders CSV.
     */
    import_amazon_receipts: defineCatalogAction({
        group: 'paperless',
        name: 'import_amazon_receipts',
        description:
            'Upload the Amazon receipt PDFs into Paperless and set their scope (business or private) from the matching order in the Amazon orders CSV. The correspondent is Amazon and the document type is the incoming invoice. With dryRun the split is reported and nothing is uploaded. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            docDir: z.string().min(1).describe('The folder with the Amazon invoice PDFs.'),
            csvPath: z.string().min(1).describe('The Amazon "Bestellungen" CSV that says which order was business.'),
            dryRun: z.boolean().optional().describe('Report the business/private split without uploading anything.'),
            uploadOnly: z
                .boolean()
                .optional()
                .describe('Upload the new files without waiting for the OCR; a later run sets their scope.'),
        }),
        effects: 'external',
        run: async (input) => {
            const result = await importAmazonReceipts({
                docDir: input.docDir,
                csvPath: input.csvPath,
                dryRun: input.dryRun,
                uploadOnly: input.uploadOnly,
            });
            return {
                dryRun: result.dryRun,
                total: result.total,
                business: result.business,
                private: result.private,
                uploaded: result.uploaded,
                skipped: result.skipped,
                scoped: result.scoped,
                failed: result.failed,
            };
        },
    }),

    // ── The INWX invoices ──────────────────────────────────────────────────────────────────────

    /**
     * List the INWX invoices of the provider.
     *
     * The credentials come from the environment (`INWX_USERNAME`, `INWX_PASSWORD`, …) — never from
     * the input: a credential as an action field would travel through the agent.
     */
    list_inwx_invoices: defineCatalogAction({
        group: 'invoices',
        name: 'list_inwx_invoices',
        description:
            'List the invoices of the INWX domain registrar: their id, the date, the gross and net amount, the currency and the type. The INWX credentials come from the environment, never from the input. Read-only: nothing is written and nothing is journaled.',
        schemaVersion: 1,
        input: z.object({
            from: z.string().optional().describe('Only the invoices dated on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the invoices dated on or before this date (YYYY-MM-DD).'),
        }),
        effects: 'read',
        network: true,
        run: async (input) => {
            const provider = createInwxProvider();
            const filter = input.from || input.to ? { from: input.from, to: input.to } : undefined;
            return listProviderInvoices(provider, filter);
        },
    }),

    /**
     * Download the INWX invoice PDFs into a local directory.
     */
    download_inwx_invoices: defineCatalogAction({
        group: 'invoices',
        name: 'download_inwx_invoices',
        description:
            "Download the invoice PDFs of the INWX domain registrar into a local directory. The INWX credentials come from the environment, never from the input. Without an outputPath the files go into the workspace's export directory. The answer names every file with its size — never the file's body. Writes the local disk.",
        schemaVersion: 1,
        input: z.object({
            outputPath: z
                .string()
                .min(1)
                .optional()
                .describe("The directory to download into. Omit for the workspace's export directory."),
            from: z.string().optional().describe('Only the invoices dated on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the invoices dated on or before this date (YYYY-MM-DD).'),
            ids: z
                .array(z.string())
                .optional()
                .describe('Only these invoice ids (the provider invoice id). Omit for all of them.'),
        }),
        effects: 'external',
        run: async (input) => {
            const provider = createInwxProvider();
            const outputDir = outputDirFor(input.outputPath);
            const filter = input.from || input.to ? { from: input.from, to: input.to } : undefined;
            const result = await downloadProviderInvoices(provider, {
                outputDir,
                filter,
                ids: input.ids,
            });
            return {
                source: result.source,
                downloaded: result.downloaded,
                errors: result.errors,
                outputDir,
                summary: summarize(
                    `${result.downloaded} Rechnungen`,
                    outputDir,
                    result.details.reduce((sum, d) => sum + fileSize(d.path), 0),
                ),
                files: result.details.map((d) => ({
                    id: d.id,
                    filename: d.filename,
                    path: d.path,
                    sizeBytes: fileSize(d.path),
                })),
            };
        },
    }),

    /**
     * Import the INWX invoices into Paperless, with the LLM extraction.
     */
    import_inwx_invoices: defineCatalogAction({
        group: 'invoices',
        name: 'import_inwx_invoices',
        description:
            'Import the invoices of the INWX domain registrar into Paperless and fill the invoice fields with the LLM extraction. The INWX credentials come from the environment, never from the input. With dryRun the invoices are listed and nothing is uploaded. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            from: z.string().optional().describe('Only the invoices dated on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the invoices dated on or before this date (YYYY-MM-DD).'),
            ids: z.array(z.string()).optional().describe('Only these invoice ids (the provider invoice id).'),
            dryRun: z.boolean().optional().describe('List the invoices without uploading anything.'),
            skipExtraction: z
                .boolean()
                .optional()
                .describe('Skip the LLM extraction; the provider metadata is still applied.'),
            providerKey: z.string().min(1).optional().describe('The provider key in the sync config. Default "inwx".'),
        }),
        effects: 'external',
        run: async (input) => {
            const provider = createInwxProvider();
            const filter = input.from || input.to ? { from: input.from, to: input.to } : undefined;
            const result = await importProviderInvoices(provider, {
                filter,
                ids: input.ids,
                dryRun: input.dryRun,
                skipExtraction: input.skipExtraction,
                providerKey: input.providerKey ?? 'inwx',
            });
            return {
                source: result.source,
                imported: result.imported,
                duplicates: result.duplicates,
                skipped: result.skipped,
                errors: result.errors,
                details: result.details,
            };
        },
    }),

    /**
     * Update the Paperless documents of the INWX invoices with fresh provider metadata.
     */
    update_inwx_invoices: defineCatalogAction({
        group: 'invoices',
        name: 'update_inwx_invoices',
        description:
            'Update the Paperless documents of the INWX invoices with the fresh metadata of the provider: the invoice number, the dates and the amounts. A document the provider does not know is reported as not found. The INWX credentials come from the environment, never from the input. With dryRun nothing is changed. Writes the Paperless instance.',
        schemaVersion: 1,
        input: z.object({
            from: z.string().optional().describe('Only the invoices dated on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the invoices dated on or before this date (YYYY-MM-DD).'),
            ids: z.array(z.string()).optional().describe('Only these invoice ids (the provider invoice id).'),
            dryRun: z.boolean().optional().describe('List what would be updated without changing anything.'),
            skipExtraction: z
                .boolean()
                .optional()
                .describe('Skip the LLM extraction; the provider metadata is still applied.'),
            providerKey: z.string().min(1).optional().describe('The provider key in the sync config. Default "inwx".'),
        }),
        effects: 'external',
        run: async (input) => {
            const provider = createInwxProvider();
            const filter = input.from || input.to ? { from: input.from, to: input.to } : undefined;
            const result = await updateProviderInvoices(provider, {
                filter,
                ids: input.ids,
                dryRun: input.dryRun,
                skipExtraction: input.skipExtraction,
                providerKey: input.providerKey ?? 'inwx',
            });
            return {
                source: result.source,
                updated: result.updated,
                notFound: result.notFound,
                skipped: result.skipped,
                errors: result.errors,
                details: result.details,
            };
        },
    }),

    // ── The Qonto invoice ──────────────────────────────────────────────────────────────────────

    /**
     * Update a Qonto DRAFT invoice in place. The CLI's `qonto invoice update` calls the same
     * `qontoUpdateInvoice`. A draft reaches nobody, so — like creating one — no approval.
     */
    update_qonto_invoice: defineCatalogAction({
        group: 'qonto',
        name: 'update_qonto_invoice',
        description:
            'Update an existing Qonto DRAFT invoice in place from { client, invoice }. The line items are replaced in full. The customer is matched by name. Nothing is sent. Use dryRun to see the rebuilt payload without changing the draft. Writes the Qonto instance.',
        schemaVersion: 1,
        input: z.object({
            invoiceId: z.string().min(1).describe('The id of the Qonto draft invoice to update.'),
            client: s.qontoClientSchema.describe('The customer to bill, matched by name.'),
            invoice: s.qontoInvoiceSpecSchema.describe('The new invoice content; the items replace the old ones.'),
            dryRun: z.boolean().optional().describe('Rebuild the payload, but change nothing.'),
        }),
        effects: 'external',
        onCopy: 'live',
        run: (input) =>
            qontoUpdateInvoice(input.invoiceId, {
                client: { ...input.client, kind: input.client.kind ?? 'company' } as CreateClientBody,
                invoice: input.invoice as InvoiceSpec,
                dryRun: input.dryRun === true,
            }),
    }),

    /**
     * Mail a finalized Qonto invoice to the customer.
     *
     * The mail goes OUT to somebody who did not give the order — so the call waits for the
     * person's approval (ADR 0008's middle tier). Without `confirm` the answer is the preview of
     * the exact payload, so a person can read it before it goes out.
     */
    send_qonto_invoice: defineCatalogAction({
        group: 'qonto',
        name: 'send_qonto_invoice',
        description:
            "Send a finalized Qonto invoice to the customer by email. The mail goes out to somebody who did not give the order, so the call waits for the person's approval before it sends. Without confirm the answer is the preview of the exact payload — the recipients, the subject and the body, with the earlier sends the app knows of (`alreadySent`). Every send goes into the invoice's mail history. Writes the Qonto instance.",
        schemaVersion: 1,
        input: z.object({
            invoiceId: z.string().min(1).describe('The id of the finalized Qonto invoice.'),
            to: z.string().min(1).describe('The recipient of the mail. Several addresses separated by commas.'),
            subject: z.string().min(1).describe('The subject of the mail.'),
            body: z.string().optional().describe('The text of the mail. Omit for an empty body.'),
            copyToSelf: z.boolean().optional().describe('Send a copy to the own mailbox. Default true.'),
            entityId: z
                .string()
                .optional()
                .describe(
                    'The entity of the invoice, for its mail history. Needed only when several bill through Qonto.',
                ),
            confirm: z.boolean().optional().describe('Actually send the mail. Without it the answer is the preview.'),
        }),
        effects: 'external',
        onCopy: 'live',
        approval: true,
        approvalReason: 'The invoice mail reaches a customer — the person decides whether it goes out and to whom.',
        run: async (input) => {
            const result = await qontoSendInvoice(
                input.invoiceId,
                {
                    sendTo: input.to,
                    subject: input.subject,
                    body: input.body,
                    copyToSelf: input.copyToSelf ?? true,
                },
                { confirm: input.confirm, entityId: input.entityId },
            );
            return {
                sent: result.sent,
                invoiceId: result.invoiceId,
                note: 'sent' in result ? result.note : undefined,
                body: result.body,
                alreadySent: result.alreadySent,
                logError: result.logError ?? undefined,
            };
        },
    }),

    // ── The transactions ───────────────────────────────────────────────────────────────────────

    /**
     * Pull the new transactions of every source into the local store.
     *
     * Qonto runs unattended. FinTS may want a TAN — and an agent cannot answer a TAN prompt, so
     * the FinTS accounts are **not** synced: they are reported as `needsPerson` and the person
     * syncs them themselves. The action never waits for a prompt it cannot answer.
     */
    sync_transactions: defineCatalogAction({
        group: 'transactions',
        name: 'sync_transactions',
        description:
            'Pull the new transactions of every source into the local store. Qonto runs unattended; the FinTS accounts are synced on the command line only, where the terminal asks for a TAN; everywhere else they are reported as needsPerson, because an agent cannot answer the bank. The answer names every account with the fetched, added and updated counts. Writes the local store.',
        schemaVersion: 1,
        input: z.object({
            account: z
                .string()
                .min(1)
                .optional()
                .describe('Only this account: "qonto" or a FinTS account name. Omit for all of them.'),
            from: z.string().optional().describe('Force the start date (YYYY-MM-DD); overrides the cursor.'),
            full: z.boolean().optional().describe('Ignore the cursor and pull the whole available history.'),
        }),
        effects: 'external',
        run: async (input, context) => {
            // Off the terminal the FinTS accounts are NOT even asked: the bank may want a TAN, and
            // an agent cannot answer it. They are named as needing the person instead.
            const atTerminal = context?.origin === 'cli';
            const { reports } = await syncTransactions({
                account: input.account,
                from: input.from,
                full: input.full,
                skipFints: !atTerminal,
            });
            const needsPerson = atTerminal || input.account === 'qonto' ? [] : fintsAccountNames(input.account);
            return {
                accounts: reports.map((r) => ({
                    accountKey: r.accountKey,
                    source: r.source,
                    from: r.from,
                    fetched: r.fetched,
                    added: r.added,
                    updated: r.updated,
                    total: r.total,
                    error: r.error,
                })),
                needsPerson,
            };
        },
    }),

    // ── The filing protocol import ─────────────────────────────────────────────────────────────

    /**
     * Read the ELSTER transmission protocols (PDF) and record them in the filing register.
     */
    import_filing_protocols: defineCatalogAction({
        group: 'filing',
        name: 'import_filing_protocols',
        description:
            'Read the ELSTER transmission protocols (PDF) and record them in the filing register: which entity, which kind of return, which period and what was declared. A protocol of an entity the manifest does not know is refused — the tax number on the protocol must belong to a known entity. With dryRun the register is not changed. Writes the local store.',
        schemaVersion: 1,
        input: z.object({
            files: z
                .array(z.string())
                .min(1)
                .describe('The paths of the protocol PDFs (the ELSTER Übertragungsprotokoll).'),
            dryRun: z.boolean().optional().describe('Report what would be recorded, and record nothing.'),
        }),
        effects: 'local',
        run: (input) => {
            const plan = importProtokolle(input.files, { dryRun: input.dryRun ?? false });
            return {
                dryRun: input.dryRun ?? false,
                filings: plan.map((item) => ({
                    file: item.file,
                    entityId: item.input.entityId,
                    kind: item.input.kind,
                    period: item.input.period,
                    filedAt: item.input.filedAt,
                    declaredAmount: item.input.declaredAmount,
                    note: item.input.note,
                    supersedes: item.supersedes,
                })),
            };
        },
    }),

    // ── The Qonto ⇄ Paperless match ───────────────────────────────────────────────────────────

    /**
     * Match the Qonto transactions with the Paperless documents and write the match into both
     * systems: the document gets the Qonto metadata, the transaction gets the document id.
     */
    match_qonto_paperless: defineCatalogAction({
        group: 'reconcile',
        name: 'match_qonto_paperless',
        description:
            'Match the Qonto transactions with the Paperless documents and write the match into both systems: the document gets the Qonto transaction and attachment id as custom fields, the transaction gets the document id. Only the transactions that are not matched yet are taken. With dryRun the matches are listed and nothing is written. Writes the Paperless instance and the local store.',
        schemaVersion: 1,
        input: z.object({
            dryRun: z.boolean().optional().describe('List the matches without writing anything.'),
            bankAccountId: z
                .string()
                .min(1)
                .optional()
                .describe('Only this Qonto bank account. Omit for the configured default account.'),
            iban: z.string().min(1).optional().describe('Only the transactions of this IBAN.'),
            from: z.string().optional().describe('Only the transactions settled on or after this date (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the transactions settled on or before this date (YYYY-MM-DD).'),
        }),
        effects: 'external',
        onCopy: 'live',
        run: async (input) => {
            const config = loadPaperlessConfig();
            const report = await matchQontoPaperless({
                bankAccountId: input.bankAccountId,
                iban: input.iban,
                settled_at_from: input.from,
                settled_at_to: input.to,
            });
            const result = await runAutoMatch(report, { config, dryRun: input.dryRun });
            return {
                transactions: report.transactions.length,
                imported: result.imported,
                updated: result.updated,
                skipped: result.skipped,
                errors: result.errors,
                entries: result.entries.map((e) => ({
                    transactionId: e.transactionId,
                    attachmentId: e.attachmentId,
                    fileName: e.fileName,
                    outcome: e.outcome,
                    documentId: e.documentId,
                    message: e.message,
                })),
            };
        },
    }),
} as const;

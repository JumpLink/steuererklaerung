/**
 * @steuererklaerung/store — the local data store: the unified NDJSON transaction store
 * (memoized) + its read/query surface, and the SQLite ledger core (schema, periods,
 * entity mapping, path). The DMS and the future native GNOME app build on this; the CLI
 * keeps the sync/normalize/EÜR-seeding side on top of it. Pure TS, Node + GJS.
 */

// One writer at a time for a file
export * from "./file-lock.ts";

// Transaction store + model + query
export * from "./transactions/store.ts";
export * from "./transactions/unified.ts";
export * from "./transactions/search.ts";
export * from "./transactions/statements.ts";

// SQLite ledger core
export * from "./ledger/db.ts";
export * from "./ledger/scope.ts";
export * from "./ledger/read-only.ts";
export * from "./ledger/schema.ts";
export * from "./ledger/periods.ts";
export * from "./ledger/types.ts";
export * from "./ledger/entities.ts";
export * from "./ledger/document-use.ts";
export * from "./ledger/path.ts";

// Per-transaction bookkeeping decisions (the decision layer)
export * from "./classifications/types.ts";
export * from "./classifications/repo.ts";

// Erstattungen: refund → original debit links and rejected candidates
export * from "./refunds/types.ts";
export * from "./refunds/repo.ts";

// Verträge: contracts, their linked bookings and documents (ADR 0004)
export * from "./contracts/types.ts";
export * from "./contracts/repo.ts";

// The assistant's approval queue (ADR 0008)
export * from "./approvals/types.ts";
export * from "./approvals/repo.ts";

// The command journal (ADR 0006)
export * from "./commands/types.ts";
export * from "./commands/repo.ts";
export * from "./commands/row-hash.ts";

// Splitbuchungen: one booking split into parts (overlay over the unchanged transaction)
export * from "./splits/types.ts";
export * from "./splits/repo.ts";

// Projektzuordnung: which project an expense belongs to (a per-booking decision)
export * from "./project-links/types.ts";
export * from "./project-links/repo.ts";
export * from "./invoice-projects/types.ts";
export * from "./invoice-projects/repo.ts";
export * from "./invoice-payments/repo.ts";

// Belege aus einem Mail-Ordner: where the last fetch stopped (UID + UIDVALIDITY) and what it said
export * from "./mail-eingang/types.ts";
export * from "./mail-eingang/repo.ts";

// Contacts (parties) master
export * from "./contacts/types.ts";
export * from "./contacts/repo.ts";
export * from "./contacts/match.ts";
export * from "./time/types.ts";
export * from "./time/repo.ts";

// Filing register (Fristen "erledigt")
export * from "./filings/types.ts";
export * from "./filings/repo.ts";

// Immutable filing snapshots (durable submission object + drift detection)
export * from "./filings/snapshots.ts";

// Fingerprint-bound filing sign-offs (the human release a submission gate binds to)
export * from "./filings/signoffs.ts";

// Filing-document links (Bescheide / Finanzamt letters / proofs attached to a register entry)
export * from "./filings/documents.ts";

// What happens to a filing after it was sent (letters, notices, notes for the next return)
export * from "./filings/events.ts";

// What is written to the tax office about a filing
export * from "./filings/messages.ts";

// Assessed tax key figures per Veranlagungsjahr (zvE read off a Steuerbescheid, with its document)
export * from "./tax/types.ts";
export * from "./tax/repo.ts";

// What others reported to the tax administration about a person, fetched from ELSTER
export * from "./tax/prefilled.ts";

// Outgoing invoices (self provider)
export * from "./invoices/types.ts";
export * from "./invoices/totals.ts";
export * from "./invoices/numbering.ts";
export * from "./invoices/validate.ts";
export * from "./invoices/repo.ts";
export * from "./invoices/mail-log.ts";
export * from "./invoices/reminders.ts";

/**
 * The catalog's READ actions, part 2 (ADR 0006 step 2d, slice 2).
 *
 * The first read module (`reads.ts`) holds the REPORTS — the numbers a filing is built from. This
 * one holds the READS the CLI offers beside them: the approvals, the command journal, the
 * projects, the time entries, the ledger state, the configuration, the API probe, the Paperless
 * and Qonto lookups, the financing calculations, the revenue listing and the exports.
 *
 * ## The same rules as the reports
 *
 *   - Every read **calls the same core function the CLI calls**, so the agent and the person never
 *     disagree about a fact.
 *   - A read returns **structured data**, not formatted text.
 *   - A read is **not** a command: no id, no journal row, no serialization.
 *
 * ## The `network` flag
 *
 * A read says with its own `network` flag whether it leaves the machine. A read that asks Paperless
 * for the invoice fields is `true`; a read that only opens the ledger is `false`. The MCP layer
 * DERIVES the `openWorldHint` annotation from it — so the flag is written where the action is, and
 * there is no second list of "which reads reach the network" to drift.
 *
 * ## The secret rule
 *
 * A read whose ANSWER may carry a secret must not be exposed to an agent — the answer travels
 * through the model provider just like an input would. Two shapes of answer are dangerous here:
 *
 *   - Paperless' **mail accounts** carry the IMAP password in their `password` field (Paperless
 *     obfuscates it, but the API contract says it is there). The read **strips** the field, so the
 *     answer carries the mailbox setup and never the credential.
 *   - The **configuration** carries tokens and PINs. The read runs it through `redactSecrets`,
 *     the core's own redaction, so the answer carries the setup and never the credential.
 *
 * A read that cannot be made safe is exempt — but neither of the two above needed that.
 */

import { z } from 'zod';

import { getApprovalRequest, listApprovalRequests } from '../../actions/assistant/approvals.ts';
import { commandById, commandJournal } from '../../actions/commands.ts';
import { checkApiConnections } from '../../actions/check-apis.ts';
import { camtExportList, camtExportSearch, camtExportSummary } from '../../actions/camt-export.ts';
import { loadSteuerkontoScope, steuerkontoReport } from '../../actions/elster/steuerkonto.ts';
import { berechneBedarf } from '../../actions/finanzierung/bedarf.ts';
import { berechneHaushalt } from '../../actions/finanzierung/haushalt.ts';
import { berechneSzenarien } from '../../actions/finanzierung/szenario.ts';
import { berechneUnterlagen } from '../../actions/finanzierung/unterlagen.ts';
import { ledgerStatusReport } from '../../actions/ledger.ts';
import { mailEingangStatus } from '../../actions/mail-eingang.ts';
import { hasStoredMailEingangPassword } from '../../mail/mail-eingang-secret.ts';
import {
    paperlessCorrespondent,
    paperlessCorrespondents,
    paperlessCorrespondentsAll,
    paperlessCustomField,
    paperlessCustomFields,
    paperlessDocumentType,
    paperlessMailAccount,
    paperlessMailAccounts,
    paperlessMailRule,
    paperlessMailRules,
    paperlessProcessedMail,
    paperlessProcessedMailItem,
    paperlessTag,
} from '../../actions/paperless/read.ts';
import { paperlessZuordnungForEntity } from '../../actions/paperless/zuordnung.ts';
import { getProject, listProjects } from '../../actions/projects.ts';
import { loadProjektRegeln } from '../../actions/projekt-zuordnung.ts';
import {
    qontoBankAccount,
    qontoBankAccounts,
    qontoClientInvoices,
    qontoClients,
    qontoOrg,
    qontoStatement,
    qontoStatements,
} from '../../actions/qonto.ts';
import { qontoExportList, qontoExportSearch, qontoExportSummary } from '../../actions/qonto-export.ts';
import { currentTracking, listTime, timeSummary } from '../../actions/time.ts';
import { buildUmsatzAufstellung } from '../../actions/umsatz-aufstellung.ts';
import { loadManifest } from '../../config/manifest.ts';
import { defaultEntityFor } from '../../config/entities.ts';
import {
    readApp,
    readFints,
    readPaperless,
    redactSecrets,
    resolveEntities,
    resolveEntity,
    resolveEntityFinanzierung,
} from '../../config/accessors.ts';
import { getManifestPath, loadPaperlessConfig } from '../../config/index.ts';
import { defineCatalogAction } from './group.ts';

/** The manifest path, so a read can be pointed at a fixture. */
const manifestPathSchema = z
    .string()
    .optional()
    .describe('Path to the manifest (steuererklaerung.json). Defaults to the app’s own manifest path.');

/** The entity a read is about — resolved by the core, like every other read. */
const entityIdSchema = z
    .string()
    .optional()
    .describe('The workspace entity to read, e.g. "privat". Omit for the default entity.');

/**
 * The Paperless list filters — the same ones the CLI's list commands take.
 *
 * `page`/`pageSize` are the CLI's `--page`/`--page-size`; the Paperless client does the paging.
 */
const paperlessListInput = z.object({
    page: z.number().int().min(1).optional().describe('The page to fetch, 1-based.'),
    pageSize: z.number().int().min(1).max(500).optional().describe('How many entries per page.'),
    path: manifestPathSchema,
});

/**
 * The read actions of this module, by name.
 *
 * They are NOT registered here — the catalog's `index.ts` defines them, so the catalog stays the
 * one list. This module only holds the actions' bodies.
 */
export const READ_ACTIONS_2 = {
    // ── The assistant's approval queue ───────────────────────────────────────────────────────

    /**
     * The approval requests the assistant queued — the writes waiting for the person's nod.
     * The CLI's `approvals list` calls the same `listApprovalRequests`.
     */
    list_approval_requests: defineCatalogAction({
        group: 'workspace',
        name: 'list_approval_requests',
        description:
            'List the assistant’s approval requests: the writes that were queued and wait for the person to decide, with their status, their tool and what they would change. Read-only: nothing is written and nothing is journaled. Returns the requests as data.',
        schemaVersion: 1,
        input: z.object({
            status: z
                .enum(['pending', 'approved', 'rejected', 'expired', 'running', 'executed', 'failed'])
                .optional()
                .describe('Only the requests with this status. Omit for all of them.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => listApprovalRequests(input.status),
    }),

    /**
     * One approval request, by id. The CLI's `approvals show` calls the same `getApprovalRequest`.
     */
    get_approval_request: defineCatalogAction({
        group: 'workspace',
        name: 'get_approval_request',
        description:
            'Read one approval request of the assistant: its status, the tool that waits for the person’s nod, what it would change and what it decided. Read-only: nothing is written and nothing is journaled. Returns the request as data, or null when there is none.',
        schemaVersion: 1,
        input: z.object({
            id: z.string().describe('The id of the approval request.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => getApprovalRequest(input.id),
    }),

    // ── The command journal ───────────────────────────────────────────────────────────────────

    /**
     * The journal of the commands that ran: what was written, by whom, when, and whether it
     * succeeded. The CLI's `commands list` calls the same `commandJournal`.
     */
    list_command_journal: defineCatalogAction({
        group: 'workspace',
        name: 'list_command_journal',
        description:
            'Read the command journal: every write that ran, with its action, its origin, its result and the time it ran. Read-only: nothing is written and nothing is journaled. Returns the entries as data.',
        schemaVersion: 1,
        input: z.object({
            limit: z.number().int().min(1).max(1000).optional().describe('How many rows to return at most.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => commandJournal({ limit: input.limit }),
    }),

    /**
     * One journal row, by id. The CLI's `commands show` calls the same `commandById`.
     */
    get_command_journal_entry: defineCatalogAction({
        group: 'workspace',
        name: 'get_command_journal_entry',
        description:
            'Read one row of the command journal by its id: the action, the input (with the secrets redacted), the result and the time. Read-only: nothing is written and nothing is journaled. Returns the row as data, or null when there is none.',
        schemaVersion: 1,
        input: z.object({
            id: z.string().describe('The id of the journal row.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => commandById(input.id),
    }),

    // ── The projects ─────────────────────────────────────────────────────────────────────────

    /**
     * The projects of an entity. The CLI's `projects list` calls the same `listProjects`.
     */
    list_projects: defineCatalogAction({
        group: 'projects',
        name: 'list_projects',
        description:
            'List the projects of an entity: their name, their customer and their domains. Read-only: nothing is written and nothing is journaled. Returns the projects as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => listProjects(input.entityId ?? ''),
    }),

    /**
     * One project, by id. The CLI's `projects show` calls the same `getProject`.
     */
    get_project: defineCatalogAction({
        group: 'projects',
        name: 'get_project',
        description:
            'Read one project by its id: its name, its customer, its status, its budget and its time entries. Read-only: nothing is written and nothing is journaled. Returns the project as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            id: z.string().describe('The id of the project.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => getProject(input.entityId ?? '', input.id),
    }),

    /**
     * The project's own assignment rules — the patterns that decide which bookings belong to it.
     * The CLI's `projects rules` calls the same `loadProjektRegeln`.
     */
    list_project_rules: defineCatalogAction({
        group: 'projects',
        name: 'list_project_rules',
        description:
            'List the assignment rules of an entity: the patterns that decide which bookings belong to which project. Read-only: nothing is written and nothing is journaled. Returns the rules as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => loadProjektRegeln(input.entityId ?? ''),
    }),

    // ── The time tracking ────────────────────────────────────────────────────────────────────

    /**
     * The time entries. The CLI's `time list` calls the same `listTime`.
     */
    list_time_entries: defineCatalogAction({
        group: 'projects',
        name: 'list_time_entries',
        description:
            'List the time entries: what was worked on, when, for which project and customer, and whether it has been billed yet. Read-only: nothing is written and nothing is journaled. Returns the entries as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            from: z.string().optional().describe('Only the entries that start on or after this day (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the entries that start on or before this day (YYYY-MM-DD).'),
            project: z.string().optional().describe('Only the entries of this project.'),
            contactId: z.string().optional().describe('Only the entries of this customer.'),
            unbilled: z.boolean().optional().describe('Only the entries that are not on an invoice yet.'),
        }),
        effects: 'read',
        network: false,
        run: (input) =>
            listTime({
                entityId: input.entityId,
                from: input.from,
                to: input.to,
                project: input.project,
                contactId: input.contactId,
                unbilled: input.unbilled,
            }),
    }),

    /**
     * The time summary per project. The CLI's `time report` calls the same `timeSummary`.
     */
    time_report: defineCatalogAction({
        group: 'projects',
        name: 'time_report',
        description:
            'Summarise the time entries per project: the hours worked, the billable ones and the ones already on an invoice. Read-only: nothing is written and nothing is journaled. Returns the summary as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            from: z.string().optional().describe('Only the entries that start on or after this day (YYYY-MM-DD).'),
            to: z.string().optional().describe('Only the entries that start on or before this day (YYYY-MM-DD).'),
            unbilled: z.boolean().optional().describe('Only the entries that are not on an invoice yet.'),
        }),
        effects: 'read',
        network: false,
        run: (input) =>
            timeSummary({
                entityId: input.entityId,
                from: input.from,
                to: input.to,
                unbilled: input.unbilled,
            }),
    }),

    /**
     * The timer that is running right now. The CLI's `time status` calls the same
     * `currentTracking`.
     */
    current_time_tracking: defineCatalogAction({
        group: 'projects',
        name: 'current_time_tracking',
        description:
            'Read the time tracking that is running right now: the project, the description and when it started. Read-only: nothing is written and nothing is journaled. Returns the running entry as data, or null when no timer runs.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => currentTracking(input.entityId ?? ''),
    }),

    // ── The ledger ───────────────────────────────────────────────────────────────────────────

    /**
     * The state of the ledger: the accounts, the transactions, the periods. The CLI's
     * `ledger status` calls the same `ledgerStatusReport`.
     */
    ledger_status: defineCatalogAction({
        group: 'workspace',
        name: 'ledger_status',
        description:
            'Read the state of the ledger: the accounts it holds, how many transactions they carry, the last import and the locked periods. Read-only: nothing is written and nothing is journaled. Returns the status as data.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: false,
        run: () => ledgerStatusReport(),
    }),

    // ── The configuration ────────────────────────────────────────────────────────────────────

    /**
     * The mailbox setup of the Belege-Eingang — WITHOUT the password.
     *
     * The secret rule at work: the password lives in the keychain, and the answer says only
     * whether one is stored. The mailbox setup itself — host, folder, sender filter — is not a
     * secret, so the answer carries it.
     */
    show_mail_config: defineCatalogAction({
        group: 'workspace',
        name: 'show_mail_config',
        description:
            'Read the mailbox setup of the Belege-Eingang: the server, the folder, the sender filter and when it fetches. The password is NEVER part of the answer — the answer says only whether one is stored in the keychain. Read-only: nothing is written and nothing is journaled. Returns the setup as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const entityId = input.entityId ?? defaultEntityId();
            return mailEingangStatus(entityId, hasStoredMailEingangPassword(entityId));
        },
    }),

    /**
     * The resolved configuration, with the secrets redacted. The CLI's `config show` calls the
     * same `loadManifest` + `resolveEntity` and redacts with the same `redactSecrets`.
     */
    show_config: defineCatalogAction({
        group: 'workspace',
        name: 'show_config',
        description:
            'Read the resolved configuration: the entities, their accounts and their sections. Every secret (token, key, PIN, password) is redacted before the answer leaves — the answer carries the setup, never a credential. Read-only: nothing is written and nothing is journaled. Returns the configuration as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().optional().describe('Only this entity, e.g. "privat". Omit for the whole manifest.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const path = input.path ?? getManifestPath();
            const manifest = loadManifest(path);
            if (input.entityId) return redactSecrets(resolveEntity(manifest, input.entityId));
            return redactSecrets({
                version: manifest.version,
                app: readApp(manifest),
                paperless: readPaperless(manifest),
                fints: readFints(manifest),
                entities: resolveEntities(manifest),
            });
        },
    }),

    /**
     * The schema check of the configuration. The CLI's `config validate` checks the same manifest.
     */
    validate_config: defineCatalogAction({
        group: 'workspace',
        name: 'validate_config',
        description:
            'Check the configuration against its schema: the manifest version, the entities, the sections each one has and the recurring schedules. Read-only: nothing is written and nothing is journaled. Returns the result as data.',
        schemaVersion: 1,
        input: z.object({
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const path = input.path ?? getManifestPath();
            const manifest = loadManifest(path);
            return {
                valid: true,
                path,
                version: manifest.version,
                entities: manifest.entities.map(
                    (e: { id: string; kind: string; elster?: unknown; est?: unknown; recurring?: unknown[] }) => ({
                        id: e.id,
                        kind: e.kind,
                        elster: !!e.elster,
                        est: !!e.est,
                        recurring: e.recurring?.length ?? 0,
                    }),
                ),
                sections: {
                    app: !!manifest.app,
                    paperless: !!manifest.paperless,
                    fints: !!manifest.fints,
                },
            };
        },
    }),

    // ── The API probe ────────────────────────────────────────────────────────────────────────

    /**
     * Whether the configured back-ends answer. The CLI's `check-apis` calls the same probes.
     */
    check_apis: defineCatalogAction({
        group: 'workspace',
        name: 'check_apis',
        description:
            'Probe the configured back-ends — Paperless, Qonto, INWX, FinTS — and report which one answers and what it said. Read-only: nothing is written and nothing is journaled. Returns the probe result as data.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: true,
        run: () => checkApiConnections(),
    }),

    // ── The revenue listing ──────────────────────────────────────────────────────────────────

    /**
     * The revenue listing (Umsatzaufstellung) of an entity and year. The CLI's
     * `umsatz-aufstellung` calls the same `buildUmsatzAufstellung`.
     */
    build_revenue_listing: defineCatalogAction({
        group: 'elster',
        name: 'build_revenue_listing',
        description:
            'Build the revenue listing (Umsatzaufstellung) of an entity and year: every revenue row, the total, and how complete the listing is. Read-only: nothing is written and nothing is journaled. Returns the listing as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            year: z.number().int().min(1990).max(2100).describe('The year the listing is about, e.g. 2025.'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            buildUmsatzAufstellung(loadPaperlessConfig(), {
                entityId: input.entityId ?? '',
                year: input.year,
            }),
    }),

    // ── The tax account ──────────────────────────────────────────────────────────────────────

    /**
     * The tax payments and refunds that flowed through the accounts, by entity and tax.
     *
     * The CLI's `elster steuerkonto` calls the same `steuerkontoReport` over the same scope.
     */
    get_tax_account_report: defineCatalogAction({
        group: 'elster',
        name: 'get_tax_account_report',
        description:
            'Read the tax account: the VAT, the trade tax and the income tax payments and refunds that flowed through the accounts, by entity and tax year — the cross-check against Mein ELSTER. Read-only: nothing is written and nothing is journaled. Returns the report as data.',
        schemaVersion: 1,
        input: z.object({
            year: z.number().int().min(1990).max(2100).describe('The tax year the report is about, e.g. 2025.'),
            accountKeys: z
                .array(z.string())
                .optional()
                .describe('The store account keys to scan. Omit for all CAMT accounts.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => steuerkontoReport(loadSteuerkontoScope(), input.year, input.accountKeys),
    }),

    // ── The financing calculations ───────────────────────────────────────────────────────────

    /**
     * The financing need of a plan. The CLI's `finanzierung bedarf` calls the same `berechneBedarf`.
     */
    compute_financing_need: defineCatalogAction({
        group: 'financing',
        name: 'compute_financing_need',
        description:
            'Compute the financing need of a plan: what it costs, what comes back and the gap that has to be financed. Read-only: nothing is written and nothing is journaled. Returns the calculation as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            auszahlungVerkaeufer: z
                .number()
                .optional()
                .describe('Replace the payout to the sellers with this figure (in cents).'),
            sanierung: z.number().optional().describe('Replace the renovation tranche with this figure (in cents).'),
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const cfg = requireFinanzierung(input.entityId ?? '');
            return berechneBedarf(cfg.bedarf, {
                auszahlungVerkaeufer: input.auszahlungVerkaeufer,
                sanierung: input.sanierung,
            });
        },
    }),

    /**
     * The household budget of a plan. The CLI's `finanzierung haushalt` calls the same
     * `berechneHaushalt`.
     */
    compute_household_budget: defineCatalogAction({
        group: 'financing',
        name: 'compute_household_budget',
        description:
            'Compute the household budget of a plan: the income, the expenses per post and what is left over every month. Read-only: nothing is written and nothing is journaled. Returns the calculation as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const cfg = requireFinanzierung(input.entityId ?? '');
            return berechneHaushalt(cfg.haushalt);
        },
    }),

    /**
     * The scenarios of a financing plan. The CLI's `finanzierung szenario` calls the same
     * `berechneSzenarien`.
     */
    compute_financing_scenarios: defineCatalogAction({
        group: 'financing',
        name: 'compute_financing_scenarios',
        description:
            'Compute the scenarios of a financing plan: the variants with their rate, their term and what each one costs over the whole time. Read-only: nothing is written and nothing is journaled. Returns the scenarios as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            angebot: z
                .record(z.string(), z.unknown())
                .optional()
                .describe('The offer to compute with, instead of the first one the entity holds.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const cfg = requireFinanzierung(input.entityId ?? '');
            return berechneSzenarien(cfg, {
                angebot: input.angebot as never,
            });
        },
    }),

    /**
     * The documents a financing plan needs. The CLI's `finanzierung unterlagen` calls the same
     * `berechneUnterlagen`.
     */
    compute_financing_documents: defineCatalogAction({
        group: 'financing',
        name: 'compute_financing_documents',
        description:
            'Compute the documents a financing plan needs: which ones are there, which are missing and which are outdated. Read-only: nothing is written and nothing is journaled. Returns the list as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const cfg = requireFinanzierung(input.entityId ?? '');
            return berechneUnterlagen(cfg);
        },
    }),

    // ── The exports (the files the person exports) ───────────────────────────────────────────

    /**
     * The summary of a CAMT export file. The CLI's `camt-export summary` calls the same
     * `camtExportSummary`.
     */
    camt_export_summary: defineCatalogAction({
        group: 'transactions',
        name: 'camt_export_summary',
        description:
            'Read a CAMT export file and total it: how many transactions it holds, the balance per account and the period it covers. Read-only: nothing is written and nothing is journaled. Returns the summary as data.',
        schemaVersion: 1,
        input: z.object({
            file: z.string().describe('The path of the CAMT file to read.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => camtExportSummary(input.file),
    }),

    /**
     * The transactions of a CAMT export file. The CLI's `camt-export list` calls the same
     * `camtExportList`.
     */
    camt_export_list: defineCatalogAction({
        group: 'transactions',
        name: 'camt_export_list',
        description:
            'Read a CAMT export file and list its transactions: the date, the counterparty, the purpose and the amount of each row. Read-only: nothing is written and nothing is journaled. Returns the transactions as data.',
        schemaVersion: 1,
        input: z.object({
            file: z.string().describe('The path of the CAMT file to read.'),
            limit: z.number().int().min(1).max(1000).optional().describe('How many rows to return at most.'),
            offset: z.number().int().min(0).optional().describe('How many rows to skip.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => camtExportList(input.file, { limit: input.limit, offset: input.offset }),
    }),

    /**
     * The search in a CAMT export file. The CLI's `camt-export search` calls the same
     * `camtExportSearch`.
     */
    camt_export_search: defineCatalogAction({
        group: 'transactions',
        name: 'camt_export_search',
        description:
            'Search a CAMT export file for transactions: the rows whose text, counterparty or amount matches. Read-only: nothing is written and nothing is journaled. Returns the matching transactions as data.',
        schemaVersion: 1,
        input: z.object({
            file: z.string().describe('The path of the CAMT file to read.'),
            query: z.string().optional().describe('The text to look for in the purpose or the counterparty.'),
            minAmount: z.number().optional().describe('Only the rows with at least this amount.'),
            maxAmount: z.number().optional().describe('Only the rows with at most this amount.'),
            dateFrom: z.string().optional().describe('Only the rows from this date on (YYYY-MM-DD).'),
            dateTo: z.string().optional().describe('Only the rows up to this date (YYYY-MM-DD).'),
        }),
        effects: 'read',
        network: false,
        run: (input) =>
            camtExportSearch(input.file, {
                query: input.query,
                minAmount: input.minAmount,
                maxAmount: input.maxAmount,
                dateFrom: input.dateFrom,
                dateTo: input.dateTo,
            }),
    }),

    /**
     * The summary of the Qonto XLS export. The CLI's `qonto-export summary` calls the same
     * `qontoExportSummary`.
     */
    qonto_export_summary: defineCatalogAction({
        group: 'transactions',
        name: 'qonto_export_summary',
        description:
            'Read the Qonto XLS export and total it: how many transactions it holds, the total per account and the period it covers. Read-only: nothing is written and nothing is journaled. Returns the summary as data.',
        schemaVersion: 1,
        input: z.object({
            file: z.string().optional().describe('The path of the XLS file to read. Omit for the configured export.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => qontoExportSummary(input.file),
    }),

    /**
     * The transactions of the Qonto XLS export. The CLI's `qonto-export list` calls the same
     * `qontoExportList`.
     */
    qonto_export_list: defineCatalogAction({
        group: 'transactions',
        name: 'qonto_export_list',
        description:
            'Read the Qonto XLS export and list its transactions: the date, the counterparty, the label and the amount of each row. Read-only: nothing is written and nothing is journaled. Returns the transactions as data.',
        schemaVersion: 1,
        input: z.object({
            file: z.string().optional().describe('The path of the XLS file to read. Omit for the configured export.'),
            limit: z.number().int().min(1).max(1000).optional().describe('How many rows to return at most.'),
            offset: z.number().int().min(0).optional().describe('How many rows to skip.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => qontoExportList({ file: input.file, limit: input.limit, offset: input.offset }),
    }),

    /**
     * The search in the Qonto XLS export. The CLI's `qonto-export search` calls the same
     * `qontoExportSearch`.
     */
    qonto_export_search: defineCatalogAction({
        group: 'transactions',
        name: 'qonto_export_search',
        description:
            'Search the Qonto XLS export for transactions: the rows whose label, counterparty or amount matches. Read-only: nothing is written and nothing is journaled. Returns the matching transactions as data.',
        schemaVersion: 1,
        input: z.object({
            file: z.string().optional().describe('The path of the XLS file to read. Omit for the configured export.'),
            query: z.string().optional().describe('The text to look for in the label or the counterparty.'),
            minAmount: z.number().optional().describe('Only the rows with at least this amount.'),
            maxAmount: z.number().optional().describe('Only the rows with at most this amount.'),
            dateFrom: z.string().optional().describe('Only the rows from this date on (YYYY-MM-DD).'),
            dateTo: z.string().optional().describe('Only the rows up to this date (YYYY-MM-DD).'),
        }),
        effects: 'read',
        network: false,
        run: (input) =>
            qontoExportSearch({
                file: input.file,
                query: input.query,
                minAmount: input.minAmount,
                maxAmount: input.maxAmount,
                dateFrom: input.dateFrom,
                dateTo: input.dateTo,
            }),
    }),

    // ── The Paperless lookups ───────────────────────────────────────────────────────────────

    /**
     * The correspondents of Paperless. The CLI's `paperless correspondent` shows one; this lists
     * them all, so an agent can pick the id it needs.
     */
    list_paperless_correspondents: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_correspondents',
        description:
            'List the correspondents of Paperless: the senders the documents are filed under, with their id and their name. Without a page the whole list comes back, across all pages. Read-only: nothing is written and nothing is journaled. Returns the correspondents as data.',
        schemaVersion: 1,
        input: paperlessListInput,
        effects: 'read',
        network: true,
        run: (input) =>
            input.page != null || input.pageSize != null
                ? paperlessCorrespondents({ page: input.page, page_size: input.pageSize })
                : paperlessCorrespondentsAll(),
    }),

    /**
     * One correspondent of Paperless. The CLI's `paperless correspondent` calls the same
     * `paperlessCorrespondent`.
     */
    get_paperless_correspondent: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_correspondent',
        description:
            'Read one correspondent of Paperless by its id: the name, the matching rules and how many documents are filed under it. Read-only: nothing is written and nothing is journaled. Returns the correspondent as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the correspondent.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessCorrespondent(input.id),
    }),

    /**
     * The custom fields of Paperless — the slots the app fills. The CLI's `paperless custom-fields`
     * calls the same `paperlessCustomFields`.
     */
    list_paperless_custom_fields: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_custom_fields',
        description:
            'List the custom fields of Paperless: the slots the receipts are filed into, with their id, their type and their options. Read-only: nothing is written and nothing is journaled. Returns the fields as data.',
        schemaVersion: 1,
        input: paperlessListInput,
        effects: 'read',
        network: true,
        run: (input) => paperlessCustomFields({ page: input.page, page_size: input.pageSize }),
    }),

    /**
     * One custom field of Paperless. The CLI's `paperless custom-field` calls the same
     * `paperlessCustomField`.
     */
    get_paperless_custom_field: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_custom_field',
        description:
            'Read one custom field of Paperless by its id: its name, its type, its options and what it holds. Read-only: nothing is written and nothing is journaled. Returns the field as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the custom field.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessCustomField(input.id),
    }),

    /**
     * One document type of Paperless. The CLI's `paperless document-type` calls the same
     * `paperlessDocumentType`.
     */
    get_paperless_document_type: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_document_type',
        description:
            'Read one document type of Paperless by its id: its name and how many documents carry it. Read-only: nothing is written and nothing is journaled. Returns the document type as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the document type.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessDocumentType(input.id),
    }),

    /**
     * One tag of Paperless. The CLI's `paperless tag` calls the same `paperlessTag`.
     */
    get_paperless_tag: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_tag',
        description:
            'Read one tag of Paperless by its id: its name and how many documents carry it. Read-only: nothing is written and nothing is journaled. Returns the tag as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the tag.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessTag(input.id),
    }),

    /**
     * The mail accounts of Paperless — WITHOUT the password.
     *
     * The secret rule at work: Paperless' mail account carries the IMAP password in its
     * `password` field, so the read **strips** it. The answer says which mailbox is set up and
     * where it fetches from; it never carries the credential.
     */
    list_paperless_mail_accounts: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_mail_accounts',
        description:
            'List the mail accounts of Paperless: the mailbox, its server, its folder and its sender filter. The password is NEVER part of the answer — it is stripped before the answer leaves. Read-only: nothing is written and nothing is journaled. Returns the accounts as data.',
        schemaVersion: 1,
        input: paperlessListInput,
        effects: 'read',
        network: true,
        run: async (input) =>
            withoutMailAccountPasswords(await paperlessMailAccounts({ page: input.page, page_size: input.pageSize })),
    }),

    /**
     * One mail account of Paperless — WITHOUT the password. The CLI's `paperless mail-account`
     * calls the same `paperlessMailAccount`.
     */
    get_paperless_mail_account: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_mail_account',
        description:
            'Read one mail account of Paperless by its id: the mailbox, its server, its folder and its sender filter. The password is NEVER part of the answer — it is stripped before the answer leaves. Read-only: nothing is written and nothing is journaled. Returns the account as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the mail account.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: async (input) => withoutMailAccountPasswords(await paperlessMailAccount(input.id)),
    }),

    /**
     * The mail rules of Paperless — the filters its own mail fetcher applies.
     */
    list_paperless_mail_rules: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_mail_rules',
        description:
            'List the mail rules of Paperless: the filters its own mail fetcher applies — the sender, the subject, the folder and the document type each rule files under. Read-only: nothing is written and nothing is journaled. Returns the rules as data.',
        schemaVersion: 1,
        input: paperlessListInput,
        effects: 'read',
        network: true,
        run: (input) => paperlessMailRules({ page: input.page, page_size: input.pageSize }),
    }),

    /**
     * One mail rule of Paperless.
     */
    get_paperless_mail_rule: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_mail_rule',
        description:
            'Read one mail rule of Paperless by its id: the filter it applies and where the matching mail is filed. Read-only: nothing is written and nothing is journaled. Returns the rule as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the mail rule.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessMailRule(input.id),
    }),

    /**
     * The mail Paperless has already processed.
     */
    list_paperless_processed_mail: defineCatalogAction({
        group: 'paperless',
        name: 'list_paperless_processed_mail',
        description:
            'List the mail Paperless has already processed: the subject, the sender, when it arrived and which documents it produced. Read-only: nothing is written and nothing is journaled. Returns the entries as data.',
        schemaVersion: 1,
        input: paperlessListInput,
        effects: 'read',
        network: true,
        run: (input) => paperlessProcessedMail({ page: input.page, page_size: input.pageSize }),
    }),

    /**
     * One processed mail of Paperless.
     */
    get_paperless_processed_mail_item: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_processed_mail_item',
        description:
            'Read one processed mail of Paperless by its id: the subject, the sender, when it arrived and which documents it produced. Read-only: nothing is written and nothing is journaled. Returns the entry as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.number().int().describe('The id of the processed mail.'),
            path: manifestPathSchema,
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessProcessedMailItem(input.id),
    }),

    /**
     * The assignment of a receipt — what Paperless' own rules make of it.
     *
     * The CLI's `paperless zuordnung` calls the same `paperlessZuordnung`.
     */
    get_paperless_document_assignment: defineCatalogAction({
        group: 'paperless',
        name: 'get_paperless_document_assignment',
        description:
            'Read the assignment of a receipt: what Paperless’ own rules make of it — its document type, its correspondent, its tags and its fields. Read-only: nothing is written and nothing is journaled. Returns the assignment as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: entityIdSchema,
            id: z.number().int().describe('The id of the document.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => paperlessZuordnungForEntity(input.entityId ?? defaultEntityId(), input.id),
    }),

    // ── The Qonto lookups ────────────────────────────────────────────────────────────────────

    /**
     * The outgoing invoices of Qonto — the invoices the company sent.
     *
     * The CLI's `qonto invoices` calls the same `qontoClientInvoices`.
     */
    list_qonto_invoices: defineCatalogAction({
        group: 'qonto',
        name: 'list_qonto_invoices',
        description:
            'List the outgoing invoices of Qonto: their number, their client, their amount and their status. Read-only: nothing is written and nothing is journaled. Returns the invoices as data.',
        schemaVersion: 1,
        input: z.object({
            status: z
                .string()
                .optional()
                .describe('Only the invoices with this status, e.g. "draft", "unpaid", "paid".'),
            perPage: z.number().int().min(1).optional().describe('How many entries per page.'),
            maxPages: z.number().int().min(1).optional().describe('How many pages to fetch at most.'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            qontoClientInvoices({
                status: input.status,
                perPage: input.perPage,
                maxPages: input.maxPages,
            }),
    }),

    /**
     * The Qonto organisation — the company the account belongs to.
     */
    get_qonto_organisation: defineCatalogAction({
        group: 'qonto',
        name: 'get_qonto_organisation',
        description:
            'Read the Qonto organisation: the company the account belongs to, its legal form and its address. Read-only: nothing is written and nothing is journaled. Returns the organisation as data.',
        schemaVersion: 1,
        input: z.object({
            includeExternalAccounts: z
                .boolean()
                .optional()
                .describe('Also list the accounts that belong to other organisations.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => qontoOrg(input.includeExternalAccounts ?? false),
    }),

    /**
     * The Qonto bank accounts.
     */
    list_qonto_bank_accounts: defineCatalogAction({
        group: 'qonto',
        name: 'list_qonto_bank_accounts',
        description:
            'List the bank accounts of Qonto: the IBAN, the currency and the balance of each one. Read-only: nothing is written and nothing is journaled. Returns the accounts as data.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: true,
        run: () => qontoBankAccounts(),
    }),

    /**
     * One Qonto bank account.
     */
    get_qonto_bank_account: defineCatalogAction({
        group: 'qonto',
        name: 'get_qonto_bank_account',
        description:
            'Read one bank account of Qonto by its id: the IBAN, the currency and the balance. Read-only: nothing is written and nothing is journaled. Returns the account as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.string().describe('The id of the bank account.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => qontoBankAccount(input.id),
    }),

    /**
     * The Qonto clients — the customers on the books.
     */
    list_qonto_clients: defineCatalogAction({
        group: 'qonto',
        name: 'list_qonto_clients',
        description:
            'List the clients of Qonto: the customers on the books, with their id and their name. Read-only: nothing is written and nothing is journaled. Returns the clients as data.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'read',
        network: true,
        run: () => qontoClients(),
    }),

    /**
     * The Qonto statements (Kontoauszüge).
     */
    list_qonto_statements: defineCatalogAction({
        group: 'qonto',
        name: 'list_qonto_statements',
        description:
            'List the statements of Qonto: the bank statements and their period. Read-only: nothing is written and nothing is journaled. Returns the statements as data.',
        schemaVersion: 1,
        input: z.object({
            bankAccountIds: z
                .array(z.string())
                .optional()
                .describe('Only the statements of these Qonto bank account ids.'),
            ibans: z.array(z.string()).optional().describe('Only the statements of these IBANs.'),
            periodFrom: z.string().optional().describe('Only the statements from this date on (YYYY-MM-DD).'),
            periodTo: z.string().optional().describe('Only the statements up to this date (YYYY-MM-DD).'),
        }),
        effects: 'read',
        network: true,
        run: (input) =>
            qontoStatements({
                bank_account_ids: input.bankAccountIds,
                ibans: input.ibans,
                period_from: input.periodFrom,
                period_to: input.periodTo,
            }),
    }),

    /**
     * One Qonto statement.
     */
    get_qonto_statement: defineCatalogAction({
        group: 'qonto',
        name: 'get_qonto_statement',
        description:
            'Read one statement of Qonto by its id: the period it covers and its lines. Read-only: nothing is written and nothing is journaled. Returns the statement as data.',
        schemaVersion: 1,
        input: z.object({
            id: z.string().describe('The id of the statement.'),
        }),
        effects: 'read',
        network: true,
        run: (input) => qontoStatement(input.id),
    }),
} as const;

/**
 * The entity a read is about when the caller named none.
 *
 * The core's own default: the manifest's default entity. Failing loudly when the manifest has
 * none is better than reading the wrong entity's mailbox.
 */
function defaultEntityId(): string {
    const manifest = loadManifest();
    const entity = defaultEntityFor(manifest);
    if (!entity) throw new Error('The manifest has no entity to read.');
    return entity.id;
}

/**
 * Load the entity's financing block, failing with an actionable message when it has none.
 *
 * The CLI's `finanzierung bedarf` does the same — an agent must get the same answer, not a
 * different one.
 */
function requireFinanzierung(entityId: string) {
    const cfg = resolveEntityFinanzierung(entityId);
    if (!cfg) {
        throw new Error(
            `Entity „${entityId}" hat keinen finanzierung-Block im Manifest (steuererklaerung.json). ` +
                'Lege ihn unter entities[].finanzierung an.',
        );
    }
    return cfg;
}

/**
 * Strip the `password` field off a Paperless mail account — or off every account of a list.
 *
 * Paperless' mail account carries the IMAP password (it obfuscates it in its own answers, but the
 * API contract says the field is there). A read whose answer carries a credential must not be
 * exposed, and the fix is cheaper than an exemption: the password is one field, and the mailbox
 * setup without it is what an agent actually needs.
 */
function withoutMailAccountPasswords<T>(value: T): T {
    if (Array.isArray(value)) {
        return value.map((entry) => withoutMailAccountPasswords(entry)) as unknown as T;
    }
    if (value && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
            if (key === 'password') continue;
            out[key] = withoutMailAccountPasswords(val);
        }
        return out as unknown as T;
    }
    return value;
}

/** The read actions as a list, for the catalog's `define` calls. */
export function listReadActions2() {
    return Object.values(READ_ACTIONS_2);
}

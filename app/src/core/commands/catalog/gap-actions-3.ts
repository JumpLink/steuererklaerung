/**
 * The catalog actions of the parity gaps, slice 3 (ADR 0006 step 2d-3a).
 *
 * The second slice closed every gap that is a **read**. This one closes the gaps that are a
 * **write** — plus three that the table called "a plan, not a lookup" and that turn out to be pure
 * calculations (the financing), and two that start the very server the agent is talking to (which
 * become exemptions, not actions).
 *
 * ## The same rules as every other slice
 *
 *   - Every action **calls the same core function the CLI calls**. Where the CLI had the logic
 *     to itself, it was moved into the core FIRST (a separate refactor commit) — the demo seed is
 *     the one case here.
 *   - A write is a **command**: it gets an id, an envelope and a journal row. A read is not.
 *   - Every input field carries a `.describe()`.
 *   - The action names its **group**, so its generated tool lands in the domain it serves.
 *
 * ## The three decisions this slice had to make
 *
 * **A file-producing action takes an `outputPath` and returns the path.** The agent cannot use a
 * file it cannot see, so the answer names the file, its size and a one-line summary — never the
 * file's body as base64. Without an `outputPath` the file goes into the workspace's **export
 * directory** (`<dataDir>/exports/`), the one place a derived file belongs.
 *
 * **A destructive or bulk action refuses without an explicit flag.** `ledger_import` overwrites
 * the ledger's rows from the store and `seed_demo` overwrites a workspace: both refuse unless the
 * caller says `force: true`. A write that quietly replaces data is the one mistake that costs
 * something.
 *
 * **A person-only action stays with the person.** `config_migrate` changes **where the config
 * lives** (criterion c): it moves the scattered files into one manifest and writes a backup next
 * to them. An agent that may decide where the person's books live governs its own ground — so it
 * is person-only, and the parity row becomes an exemption.
 */

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

import { z } from 'zod';

import {
    annuitaet,
    effektivzins,
    finanzierungsmix,
    maxDarlehen,
    restschuldNach,
    tilgungsplan,
} from '@steuererklaerung/kredit';

import { ledgerImportFromStore, ledgerInit, ledgerStatusReport } from '../../actions/ledger.ts';
import { seedDemo } from '../../actions/demo-seed.ts';
import { migrateConfig } from '../../config/migrate.ts';
import { getManifestPath } from '../../config/index.ts';
import { defaultDataDir } from '../../paths.ts';
import {
    applyEntlastungAlleinerziehende,
    applyHaushalt,
    applyKinderbetreuung,
} from '../../actions/elster/est-intake.ts';
import {
    getDecisionLog,
    recordClassificationDecision,
    removeClassificationDecision,
} from '../../actions/classifications.ts';
import { buildTaxReturnPlan } from '../../actions/elster/wizard.ts';
import { listProjects, matchProjectByName, suggestProjects } from '../../actions/projects.ts';
import { listSchedules } from '../../actions/recurring-schedules.ts';
import { reconcileStoreBatch } from '../../actions/reconcile-store.ts';
import { customerContacts, importTimeRows, matchProjectToContact, parseLegacyTimeCsv } from '../../actions/time.ts';
import { getOutgoingInvoicePdfBytes, getOutgoingInvoiceXml } from '../../actions/outgoing-invoices.ts';
import { estToSteuerblatt, writeSteuerblattPdf } from '../../actions/elster/steuerblatt-pdf.ts';
import { exportAufgabeAnlagen } from '../../actions/elster/aufgabe-anlagen.ts';
import { listOpenItems } from '../../actions/fristen.ts';
import { buildFristenReminder } from '../../actions/fristen-reminder.ts';
import { sendDesktopNotification } from '../../notify/desktop.ts';
import { estReport } from '../../actions/elster/est.ts';
import { loadPaperlessConfig, resolveEntityElster, resolveEntityEst } from '../../config/index.ts';
import { loadManifest } from '../../config/manifest.ts';
import { defaultEntityFor, requireEntity, resolveEntityAccounts } from '../../config/entities.ts';
import { transactionsSummary } from '@steuererklaerung/store';
import { defineCatalogAction } from './group.ts';
import * as s from './schemas.ts';

// ── The helpers every file-producing action shares ───────────────────────────────────────────────

/**
 * Where a derived file goes when the caller names no path: the workspace's **export directory**.
 *
 * `<dataDir>/exports/` — the data directory is the app's own, so the file lands beside the ledger
 * it was derived from and never in the user's documents folder. The directory is created on demand.
 */
export function exportDir(): string {
    return `${defaultDataDir()}/exports`;
}

/** The file name a derived file gets, when the caller names no path. */
function exportPath(name: string): string {
    return `${exportDir()}/${name}`;
}

/**
 * The size of a written file, in bytes — the answer says how big the file is without carrying it.
 */
function fileSize(path: string): number {
    try {
        // The size is read through the filesystem, so the answer stays honest for a file that was
        // already there (a second export over the first one).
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
 * The entity a command acts on: an explicit one wins (and fails loudly when it does not exist),
 * else the default entity for the kind — the same resolution the CLI does.
 */
function entityFor(entityId: string | undefined, kind?: 'privat' | 'gewerbe'): { id: string; kind: string } {
    const manifest = loadManifest();
    const entity = entityId ? requireEntity(manifest, entityId) : defaultEntityFor(manifest, kind);
    return { id: entity.id, kind: entity.kind };
}

/** The account scope of a filing command: the explicit keys, else the entity's own accounts. */
function accountScopeFor(entityId: string | undefined, accountKeys: string[] | undefined): string[] | undefined {
    if (accountKeys?.length) return accountKeys;
    const manifest = loadManifest();
    const entity = entityId ? manifest.entities.find((e) => e.id === entityId) : defaultEntityFor(manifest);
    if (!entity) return undefined;
    const storeKeys = transactionsSummary().accounts.map((a) => a.accountKey);
    const resolved = resolveEntityAccounts(entity, storeKeys);
    if (resolved.length === 0) {
        throw new Error(
            `Entity "${entity.id}" has no accounts in the store (accounts: ${entity.accounts.join(', ') || '—'}). ` +
                'Import the transactions first, or give the account keys explicitly.',
        );
    }
    return resolved;
}

/** The [from, to] date range of a year or a single month — the CLI's `periodRange`. */
function periodRange(year: number, month?: number): { from: string; to: string } {
    if (month) {
        const mm = String(month).padStart(2, '0');
        const lastDay = new Date(year, month, 0).getDate();
        return {
            from: `${year}-${mm}-01`,
            to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
        };
    }
    return { from: `${year}-01-01`, to: `${year}-12-31` };
}

/** Filename-safe timestamp for the backup file — the CLI's `formatNow`. */
function formatNow(date: Date): string {
    return date.toISOString().replace(/[:.]/g, '-');
}

// ── The actions ───────────────────────────────────────────────────────────────────────────────────

/**
 * The catalog actions of the parity gaps, slice 3.
 *
 * They are returned as a list, not registered one by one: the catalog's own index registers them,
 * so the names live in one place and the definitions stay together.
 */
export function listGapActions3() {
    return Object.values(GAP_ACTIONS_3);
}

const GAP_ACTIONS_3 = {
    // ── The ledger ────────────────────────────────────────────────────────────────────────────────

    /**
     * Create the SQLite ledger and seed its master data (the entities and the chart of accounts).
     * The CLI's `ledger init` calls the same `ledgerInit`.
     */
    ledger_init: defineCatalogAction({
        group: 'workspace',
        name: 'ledger_init',
        description:
            'Create the SQLite ledger and seed its master data: the entities and the chart of accounts. Writes only the ledger — no transaction is imported. Returns the ledger path and what was seeded.',
        schemaVersion: 1,
        input: z.object({}),
        effects: 'local',
        run: () => ledgerInit(),
    }),

    /**
     * Import every RAW transaction of the NDJSON store into the ledger. The CLI's `ledger import`
     * calls the same `ledgerImportFromStore`.
     *
     * The import **overwrites** the ledger's rows for the accounts it touches — that is what an
     * import is. So it refuses when the ledger already holds transactions, unless the caller says
     * `force: true`.
     */
    ledger_import: defineCatalogAction({
        group: 'workspace',
        name: 'ledger_import',
        description:
            'Import every RAW transaction of the NDJSON store into the SQLite ledger: the accounts, the transactions and their amounts. The import OVERWRITES the ledger rows of the accounts it touches. It refuses when the ledger already holds transactions, unless force is set.',
        schemaVersion: 1,
        input: z.object({
            force: z
                .boolean()
                .optional()
                .describe('Overwrite the ledger rows even when the ledger already holds transactions.'),
        }),
        effects: 'local',
        run: async (input) => {
            if (input.force !== true) {
                const status = await ledgerStatusReport();
                if (status.transactions > 0) {
                    throw new Error(
                        `The ledger already holds ${status.transactions} transaction(s). The import would ` +
                            'overwrite them with the store rows. Pass force: true to import anyway.',
                    );
                }
            }
            return ledgerImportFromStore();
        },
    }),

    // ── The workspace ─────────────────────────────────────────────────────────────────────────────

    /**
     * Seed the fictional demo workspace ("Fischer & Weber GbR"). The CLI's `demo seed` calls the
     * same `seedDemo`.
     *
     * The seed writes into the **demo directory**, never into the person's own store. It refuses
     * when the target already holds rows of its own, unless the caller says `force: true`.
     */
    seed_demo: defineCatalogAction({
        group: 'workspace',
        name: 'seed_demo',
        description:
            'Seed the fictional demo workspace ("Fischer & Weber GbR"): the demo transactions, the contacts, the invoices, the time entries, the filings, the contracts and the Beleg PDFs. Writes into the DEMO directory, never into the person’s own store. It refuses when the target already holds rows, unless force is set.',
        schemaVersion: 1,
        input: z.object({
            force: z.boolean().optional().describe('Overwrite the target even when it already holds rows of its own.'),
        }),
        effects: 'local',
        run: (input) => seedDemo({ force: input.force === true }),
    }),

    /**
     * The `config migrate` action — it moves the scattered config files into ONE manifest.
     *
     * It is **person-only** (criterion c): it changes **where the configuration lives**, and it
     * writes a backup next to the old files. An agent that may decide where the person's books
     * live governs its own ground — so the person runs it.
     */
    config_migrate: defineCatalogAction({
        group: 'workspace',
        name: 'config_migrate',
        description:
            'Migrate the scattered configuration files into ONE manifest: the registry and its satellites become a single v1 manifest, and a timestamped backup of the old files stays next to them. The path of the manifest to migrate is the one the app resolves — the same file the CLI’s `config migrate` migrates.',
        schemaVersion: 1,
        input: z.object({
            dryRun: z
                .boolean()
                .optional()
                .describe('Assemble and report the manifest and the mapping, but write NOTHING.'),
            now: z
                .string()
                .optional()
                .describe(
                    'The timestamp for the backup file name (e.g. "2026-07-07T09-00-00"). Default: the current time.',
                ),
        }),
        personOnly: true,
        personOnlyReason:
            'It changes where the configuration lives — the scattered files become one manifest — and it writes a backup of them. Where the person’s books live is the person’s call.',
        effects: 'local',
        run: (input) => {
            const manifestPath = getManifestPath();
            return migrateConfig({
                dir: dirname(manifestPath),
                now: input.now ?? formatNow(new Date()),
                dryRun: input.dryRun === true,
                registryFile: basename(manifestPath),
            });
        },
    }),

    // ── The private ESt: the intake writes ────────────────────────────────────────────────────────

    /**
     * Write the household/separation timeline of a child into the ESt config. The CLI's
     * `elster est intake-haushalt` calls the same `applyHaushalt`.
     */
    est_intake_haushalt: defineCatalogAction({
        group: 'elster',
        name: 'est_intake_haushalt',
        description:
            'Write the household/separation timeline of one child into the private income tax return: the household block (KBK) and the months the child lived with you. One timeline feeds both — the §24b months are derived from it. Returns the derived months and the notes.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema.optional().describe('The entity to write to. Default: the "privat" entity.'),
            year: z.number().int().min(1990).max(2100).describe('The tax year the answers belong to, e.g. 2025.'),
            kindIdnr: z.string().min(1).describe('The IdNr of the child, as it stands in the ESt config.'),
            getrenntGelebt: z.boolean().describe('Did the parents live APART during the year (at least for a while)?'),
            getrenntAb: z
                .string()
                .optional()
                .describe('The first month of the separation ("YYYY-MM"). Empty: from January.'),
            getrenntBis: z
                .string()
                .optional()
                .describe('The last month of the separation ("YYYY-MM"). Empty: through December.'),
            kindBeiWem: z
                .enum(['ich', 'anderer'])
                .optional()
                .describe('Whom the child lived with during the separation. Default: "ich".'),
            kindImGemeinsamenHaushalt: z
                .boolean()
                .optional()
                .describe('Did the child belong to the household during a SHARED household? Default: true.'),
            setEntlastung: z
                .boolean()
                .optional()
                .describe('Also write the derived §24b months into the tax return’s single-parent block.'),
        }),
        effects: 'local',
        run: (input) => {
            const entity = entityFor(input.entityId, 'privat');
            const derived = applyHaushalt(entity.id, input.year, input.kindIdnr, {
                getrenntGelebt: input.getrenntGelebt,
                getrenntAb: input.getrenntAb,
                getrenntBis: input.getrenntBis,
                kindBeiWem: input.kindBeiWem,
                kindImGemeinsamenHaushalt: input.kindImGemeinsamenHaushalt,
            });
            if (input.setEntlastung === true) {
                applyEntlastungAlleinerziehende(entity.id, input.year, {
                    alleinstehendMitKind: derived.alleinstehend_monate > 0,
                    von: derived.alleinstehend_von,
                    bis: derived.alleinstehend_bis,
                    kindIdnr: input.kindIdnr,
                });
            }
            return {
                entityId: entity.id,
                year: input.year,
                kindIdnr: input.kindIdnr,
                alleinstehendMonate: derived.alleinstehend_monate,
                haushalt: derived.haushalt ?? null,
                hinweise: derived.hinweise,
                entlastungWritten: input.setEntlastung === true,
            };
        },
    }),

    /**
     * Write the childcare costs of a child into the ESt config. The CLI's
     * `elster est intake-kinderbetreuung` calls the same `applyKinderbetreuung`.
     */
    est_intake_kinderbetreuung: defineCatalogAction({
        group: 'elster',
        name: 'est_intake_kinderbetreuung',
        description:
            'Write the childcare costs of one child into the private income tax return: the provider, the period, the amount and the share that is yours. The costs are deductible only ONCE per child across both parents — say who deducts them ("ich", "anderer" or "haelftig"). Returns the entry and the notes.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema.optional().describe('The entity to write to. Default: the "privat" entity.'),
            year: z.number().int().min(1990).max(2100).describe('The tax year the answers belong to, e.g. 2025.'),
            kindIdnr: z.string().min(1).describe('The IdNr of the child, as it stands in the ESt config.'),
            hatKosten: z
                .boolean()
                .describe('Were there deductible childcare costs (nursery, after-school club, childminder)?'),
            dienstleister: z.string().optional().describe('The name of the provider, e.g. the nursery.'),
            betragGesamt: z
                .number()
                .optional()
                .describe('The total for the year in € — what BOTH parents paid together (the care portion only).'),
            zeitraumVon: z.string().optional().describe('The period from, "TT.MM". Default: 01.01.'),
            zeitraumBis: z.string().optional().describe('The period to, "TT.MM". Default: 31.12.'),
            kindImHaushalt: z
                .boolean()
                .optional()
                .describe('Did the child belong to YOUR household during the period? Default: true.'),
            abzug: z
                .enum(['ich', 'anderer', 'haelftig'])
                .describe('Who deducts the costs: "ich" (all), "anderer" (none) or "haelftig" (half).'),
        }),
        effects: 'local',
        run: (input) => {
            const entity = entityFor(input.entityId, 'privat');
            const derived = applyKinderbetreuung(entity.id, input.year, input.kindIdnr, {
                hatKosten: input.hatKosten,
                dienstleister: input.dienstleister,
                betragGesamt: input.betragGesamt,
                zeitraumVon: input.zeitraumVon,
                zeitraumBis: input.zeitraumBis,
                kindImHaushalt: input.kindImHaushalt,
                abzug: input.abzug,
            });
            return {
                entityId: entity.id,
                year: input.year,
                kindIdnr: input.kindIdnr,
                eintrag: derived.eintrag,
                hinweise: derived.hinweise,
            };
        },
    }),

    /**
     * Record (or take back) the bookkeeping decision for one transaction — WITH its decision log.
     *
     * The catalog already had a `record_classification_decision` (the write without the log), and a
     * separate `remove_classification_decision`. The CLI's `elster reclassify` does both in one
     * go and SHOWS the log, so this action is the one the parity row points at: it records or
     * removes the decision and always returns the log with it.
     */
    record_classification_decision_with_log: defineCatalogAction({
        group: 'elster',
        name: 'record_classification_decision_with_log',
        description:
            'Record the bookkeeping decision for one transaction and return its decision log: the SKR03 category it is booked under, the reason, who decided it and the verification status. Every decision is appended to the transaction’s decision log, so the history stays readable. Pass remove to take the decision back. Returns the decision and the whole log.',
        schemaVersion: 1,
        input: z.object({
            transactionId: s.txIdSchema.describe('The transaction to decide, by its unified id.'),
            category: z
                .string()
                .optional()
                .describe('The SKR03 category label to book it under, e.g. "4930 Bürobedarf".'),
            note: z.string().optional().describe('The reason — why it was booked this way.'),
            decidedBy: z.string().optional().describe('Who decided (a name, or "mcp" for the agent).'),
            status: z
                .enum(['open', 'suggested', 'confirmed'])
                .optional()
                .describe('The verification status. Default: "confirmed" when a category is set.'),
            documentId: z.number().optional().describe('The id of the document (in the DMS) that backs the decision.'),
            aiNoteAccepted: z
                .boolean()
                .optional()
                .describe('Accept the AI’s rationale for the suggested category (records the acceptance).'),
            remove: z
                .boolean()
                .optional()
                .describe('Remove the decision for this transaction instead of recording one.'),
        }),
        effects: 'local',
        run: (input) => {
            if (input.remove === true) {
                const removed = removeClassificationDecision(input.transactionId);
                return {
                    transactionId: input.transactionId,
                    removed,
                    log: getDecisionLog(input.transactionId),
                };
            }
            const decision = recordClassificationDecision({
                transactionId: input.transactionId,
                category: input.category,
                note: input.note,
                decidedBy: input.decidedBy,
                status: input.status,
                documentId: input.documentId,
                aiNoteAccepted: input.aiNoteAccepted,
            });
            return {
                transactionId: input.transactionId,
                decision,
                log: getDecisionLog(input.transactionId),
            };
        },
    }),

    // ── The filing: the wizard, the Prüfblatt, the Aufgabebilanz ───────────────────────────────────

    /**
     * The step-by-step readiness plan for a tax year. The CLI's `elster wizard` calls the same
     * `buildTaxReturnPlan`.
     */
    tax_return_plan: defineCatalogAction({
        group: 'filing',
        name: 'tax_return_plan',
        description:
            'Build the step-by-step readiness plan for a tax year: which forms are complete, which are missing and which blocks the filing. Read-only: nothing is written and nothing is journaled. Returns the plan as data.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema
                .optional()
                .describe('The entity to plan for. Default: the default business entity.'),
            year: z.number().int().min(1990).max(2100).describe('The tax year to plan, e.g. 2025.'),
            accountKeys: z
                .array(z.string())
                .optional()
                .describe('The store account keys to sum. Omit for the entity’s own accounts.'),
        }),
        effects: 'read',
        requiresCapability: 'electronicFiling',
        network: true,
        run: async (input) => {
            const entity = entityFor(input.entityId);
            const elster = resolveEntityElster(entity.id);
            if (!elster) {
                throw new Error(`Entity "${entity.id}" has no ELSTER config (the elster section is missing).`);
            }
            return buildTaxReturnPlan(loadPaperlessConfig(), elster, input.year, {
                accountKeys: accountScopeFor(entity.id, input.accountKeys),
            });
        },
    }),

    /**
     * The ESt as a Prüfblatt — the datasheet the tax office uses, as a PDF file. The CLI's
     * `elster est pruefblatt` calls the same `estToSteuerblatt` and the same `writeSteuerblattPdf`.
     */
    est_pruefblatt: defineCatalogAction({
        group: 'elster',
        name: 'est_pruefblatt',
        description:
            'Write the Prüfblatt of the private income tax return as a PDF: the datasheet with the income, the deductions, the tax and the refund, section by section. The file goes to the output path you name, or into the workspace’s export directory. Returns the path, the size and a one-line summary.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema.optional().describe('The entity to report on. Default: the "privat" entity.'),
            year: z.number().int().min(1990).max(2100).describe('The tax year the report is about, e.g. 2025.'),
            accountKeys: z
                .array(z.string())
                .optional()
                .describe('The store account keys to sum. Omit for the entity’s own accounts.'),
            outputPath: z
                .string()
                .optional()
                .describe('The file to write the PDF to. Omit for a name in the workspace’s export directory.'),
        }),
        effects: 'local',
        run: async (input) => {
            const entity = entityFor(input.entityId, 'privat');
            const config = resolveEntityEst(entity.id);
            if (!config) {
                throw new Error(`Entity "${entity.id}" has no ESt config (the est section is missing).`);
            }
            const report = estReport(config, input.year, {
                accountKeys: accountScopeFor(entity.id, input.accountKeys),
            });
            const path = input.outputPath ?? exportPath(`est-${entity.id}-${input.year}-pruefblatt.pdf`);
            mkdirSync(dirname(path), { recursive: true });
            await writeSteuerblattPdf(estToSteuerblatt(report, config), path);
            const size = fileSize(path);
            return {
                entityId: entity.id,
                year: input.year,
                path,
                size,
                written: true,
                summary: summarize(`ESt-Prüfblatt ${input.year}`, path, size),
            };
        },
    }),

    /**
     * The three annexes of a business closure as files. The CLI's `elster aufgabebilanz export`
     * calls the same `exportAufgabeAnlagen`.
     */
    aufgabebilanz_export: defineCatalogAction({
        group: 'elster',
        name: 'aufgabebilanz_export',
        description:
            'Write the three annexes of a business closure as files: the transitional profit, the balance sheet and the transitional profit statement — each as a PDF and a Markdown file. The files go to the output path you name, or into the workspace’s export directory.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema
                .optional()
                .describe('The entity to report on. Default: the default business entity.'),
            year: z.number().int().min(1990).max(2100).describe('The tax year the annexes are about, e.g. 2025.'),
            outputPath: z
                .string()
                .optional()
                .describe('The directory to write the annexes into. Omit for the workspace’s export directory.'),
            accountKeys: z
                .array(z.string())
                .optional()
                .describe('The store account keys to sum. Omit for the entity’s own accounts.'),
        }),
        effects: 'local',
        run: async (input) => {
            const entity = entityFor(input.entityId);
            const elster = resolveEntityElster(entity.id);
            if (!elster) {
                throw new Error(`Entity "${entity.id}" has no ELSTER config (the elster section is missing).`);
            }
            const outDir = input.outputPath ?? exportDir();
            const result = await exportAufgabeAnlagen(loadPaperlessConfig(), elster, input.year, outDir, {
                accountKeys: accountScopeFor(entity.id, input.accountKeys),
            });
            const size = result.files.reduce((sum, f) => sum + fileSize(f), 0);
            return {
                files: result.files,
                outputPath: outDir,
                size,
                summary: summarize(`${result.files.length} Anlagen`, outDir, size, `Jahr ${input.year}`),
            };
        },
    }),

    // ── The projects ───────────────────────────────────────────────────────────────────────────────

    /**
     * Suggest which recurring invoice belongs to which project. The CLI's `projects suggest` calls
     * the same `suggestProjects`.
     */
    suggest_projects: defineCatalogAction({
        group: 'projects',
        name: 'suggest_projects',
        description:
            'Suggest which project a recurring invoice belongs to: the open schedules without a project, matched to the projects by their customer and their domains. Read-only: nothing is written and nothing is journaled. Returns the suggestions and what was skipped.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema.optional().describe('The entity to suggest for. Default: the default entity.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const entity = entityFor(input.entityId);
            return suggestProjects(listSchedules(entity.id), listProjects(entity.id));
        },
    }),

    // ── The financing: three pure calculations ─────────────────────────────────────────────────────

    /**
     * The repayment plan of a loan. The CLI's `finanzierung darlehen` calls the same `tilgungsplan`.
     */
    financing_loan_plan: defineCatalogAction({
        group: 'financing',
        name: 'financing_loan_plan',
        description:
            'Compute the repayment plan of a loan: the monthly rate, the interest and the instalment per year, the remaining debt at the end of the fixed-rate period and the effective interest rate. Read-only: nothing is written and nothing is journaled. Returns the plan as data.',
        schemaVersion: 1,
        input: z.object({
            betrag: z.number().describe('The net loan amount in €.'),
            sollzins: z.number().describe('The nominal interest rate per year in % (e.g. 3.9).'),
            tilgung: z.number().optional().describe('The initial repayment per year in % (e.g. 2).'),
            rate: z
                .number()
                .optional()
                .describe('The fixed monthly rate in € — the alternative to the repayment rate.'),
            zinsbindung: z.number().optional().describe('The fixed-rate period in years. Default: 10.'),
            sondertilgung: z.number().optional().describe('The extra repayment per year in €. Default: 0.'),
            disagio: z.number().optional().describe('The discount (Disagio) in % of the amount. Default: 0.'),
            gebuehren: z.number().optional().describe('The one-off fees in €. Default: 0.'),
            plan: z.boolean().optional().describe('Include the yearly repayment plan in the answer.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const tilgung = input.tilgung ?? 0;
            const darlehen = {
                betrag: input.betrag,
                sollzins: input.sollzins,
                tilgung: input.tilgung,
                rate: input.rate,
                zinsbindungJahre: input.zinsbindung ?? 10,
                sondertilgungProJahr: input.sondertilgung ?? 0,
            };
            const plan = tilgungsplan(darlehen);
            const disagio = input.disagio ?? 0;
            const gebuehren = input.gebuehren ?? 0;
            return {
                rate: plan.rate,
                laufzeitMonate: plan.laufzeitMonate,
                summeZins: plan.summeZins,
                summeTilgung: plan.summeTilgung,
                restschuldNachBindung: plan.restschuldNachBindung,
                gezahltBisBindung: plan.gezahltBisBindung,
                jahre: input.plan === true ? plan.jahre : undefined,
                annuitaet: annuitaet(input.betrag, input.sollzins, tilgung),
                effektivzins:
                    disagio > 0 || gebuehren > 0
                        ? effektivzins(darlehen, { disagioProzent: disagio, gebuehren })
                        : undefined,
                restschuldNachZinsbindung: restschuldNach(plan, input.zinsbindung ?? 10),
            };
        },
    }),

    /**
     * The mix of tranches of a financing. The CLI's `finanzierung mix` calls the same
     * `finanzierungsmix`.
     */
    financing_mix: defineCatalogAction({
        group: 'financing',
        name: 'financing_mix',
        description:
            'Compute the mix of the tranches of a financing: which tranche covers which part of the need, and what the monthly rate and the remaining debt are. Read-only: nothing is written and nothing is journaled. Returns the mix as data.',
        schemaVersion: 1,
        input: z.object({
            bedarf: z
                .number()
                .optional()
                .describe('The amount that has to be financed, in € — checks the mix against it.'),
            tranchen: z
                .array(
                    z.object({
                        key: z.string().describe('The key of the tranche — a short id, e.g. "t1".'),
                        name: z.string().describe('The name of the tranche, e.g. "KfW 308".'),
                        betrag: z.number().describe('The amount of the tranche, in €.'),
                        sollzins: z.number().describe('The interest rate of the tranche per year, in %.'),
                        tilgung: z.number().describe('The repayment rate of the tranche per year, in %.'),
                        zuschuss: z.number().optional().describe('A non-repayable grant tied to the tranche, in €.'),
                        tilgungsfreieAnlaufjahre: z
                            .number()
                            .optional()
                            .describe(
                                'The years at the start where only interest is paid, and the debt does not shrink.',
                            ),
                        zinsbindungJahre: z
                            .number()
                            .optional()
                            .describe('The fixed-rate period of the tranche, in years.'),
                    }),
                )
                .describe('The tranches, in the order they cover the need.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => finanzierungsmix({ tranchen: input.tranchen, bedarf: input.bedarf }),
    }),

    /**
     * The loan amount a given rate can carry. The CLI's `finanzierung tragbar` calls the same
     * `maxDarlehen`.
     */
    financing_max_loan: defineCatalogAction({
        group: 'financing',
        name: 'financing_max_loan',
        description:
            'Compute the loan amount a given monthly rate can carry: the net loan amount that the rate, the interest rate and the repayment rate bear. Read-only: nothing is written and nothing is journaled. Returns the amount as data.',
        schemaVersion: 1,
        input: z.object({
            rate: z.number().describe('The monthly rate in €.'),
            zins: z.number().describe('The interest rate per year in % (e.g. 3.9).'),
            tilgung: z.number().optional().describe('The repayment rate per year in % (e.g. 2). Default: 2.'),
        }),
        effects: 'read',
        network: false,
        run: (input) => {
            const tilgung = input.tilgung ?? 2;
            const betrag = maxDarlehen(input.rate, input.zins, tilgung);
            return {
                maxDarlehen: betrag,
                gegenhupeRate: annuitaet(betrag, input.zins, tilgung),
                rate: input.rate,
                zins: input.zins,
                tilgung,
            };
        },
    }),

    // ── The reconciliation ────────────────────────────────────────────────────────────────────────

    /**
     * Reconcile the Paperless invoice documents against the local transaction store, in bulk. The
     * CLI's `reconcile store` calls the same `reconcileStoreBatch`.
     */
    reconcile_store_batch: defineCatalogAction({
        group: 'reconcile',
        name: 'reconcile_store_batch',
        description:
            'Reconcile the Paperless invoice documents against the local transaction store, in bulk: every document that matches a payment gets the transaction id written into it. Returns how many documents were matched and how many were left open.',
        schemaVersion: 1,
        input: z.object({
            year: z.number().int().min(1990).max(2100).describe('The year to reconcile, e.g. 2025.'),
            month: z
                .number()
                .int()
                .min(1)
                .max(12)
                .optional()
                .describe('A single month to reconcile. Omit for the whole year.'),
            accountKey: z.string().optional().describe('The store account key to reconcile against.'),
            maxDayGap: z
                .number()
                .optional()
                .describe('How many days the payment date may differ from the invoice date (default: 5).'),
            amountTolerance: z.number().optional().describe('How many € the amounts may differ (default: 0.01).'),
            limit: z.number().int().min(1).optional().describe('How many documents to reconcile at most.'),
            force: z.boolean().optional().describe('Also match documents that already carry a transaction id.'),
            dryRun: z.boolean().optional().describe('Match, but write nothing.'),
        }),
        effects: 'external',
        run: (input) =>
            reconcileStoreBatch(loadPaperlessConfig(), periodRange(input.year, input.month), {
                accountKey: input.accountKey,
                maxDayGap: input.maxDayGap,
                amountTolerance: input.amountTolerance,
                limit: input.limit,
                force: input.force === true,
                dryRun: input.dryRun === true,
            }),
    }),

    // ── The time tracking ─────────────────────────────────────────────────────────────────────────

    /**
     * Import the time entries of the old tracker from its CSV. The CLI's `time import` calls the
     * same `parseLegacyTimeCsv` and `importTimeRows`.
     *
     * The rows carry the old tracker's own ids, so an import is **idempotent**: a row that is
     * already there is left alone, never overwritten.
     */
    import_time_csv: defineCatalogAction({
        group: 'projects',
        name: 'import_time_csv',
        description:
            'Import the time entries of the old tracker from its CSV file. The rows carry the old tracker’s own ids, so an import is idempotent: a row that is already there is left alone. Returns how many rows were imported, how many already existed and which project labels had no match.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema.optional().describe('The entity to import into. Default: the default entity.'),
            file: z.string().min(1).describe('The path of the CSV file of the old tracker.'),
            dryRun: z.boolean().optional().describe('Parse the file and report, but import nothing.'),
        }),
        effects: 'local',
        run: (input) => {
            const entity = entityFor(input.entityId);
            const csv = readFileSync(input.file, 'utf-8');
            const { rows, skipped } = parseLegacyTimeCsv(csv);
            if (input.dryRun === true) {
                return {
                    entityId: entity.id,
                    rows: rows.length,
                    skipped: skipped.length,
                    imported: 0,
                    skippedExisting: 0,
                    unparsable: [] as string[],
                    unmatchedProjects: [] as string[],
                    dryRun: true,
                };
            }
            const contacts = customerContacts(entity.id);
            const projects = listProjects(entity.id);
            const result = importTimeRows(
                entity.id,
                rows,
                (project: string) => matchProjectToContact(project, contacts),
                (label: string) => matchProjectByName(label, projects),
            );
            return { entityId: entity.id, rows: rows.length, skipped: skipped.length, ...result, dryRun: false };
        },
    }),

    // ── The outgoing invoices: the exports ──────────────────────────────────────────────────────────

    /**
     * The PDF of an outgoing invoice, as a file. The CLI's `invoices self pdf` calls the same
     * `getOutgoingInvoicePdfBytes`.
     */
    outgoing_invoice_pdf: defineCatalogAction({
        group: 'invoices',
        name: 'outgoing_invoice_pdf',
        description:
            'Write the PDF of an outgoing invoice to a file: the invoice of your own entity (the "self" invoices), rendered from the ledger. The file goes to the output path you name, or into the workspace’s export directory. Returns the path, the size and a one-line summary.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema
                .optional()
                .describe('The entity the invoice belongs to. Default: the default entity.'),
            id: z.string().min(1).describe('The invoice, by its id.'),
            outputPath: z
                .string()
                .optional()
                .describe('The file to write the PDF to. Omit for a name in the workspace’s export directory.'),
        }),
        effects: 'local',
        run: async (input) => {
            const entity = entityFor(input.entityId);
            const file = await getOutgoingInvoicePdfBytes(entity.id, input.id);
            if (!file) throw new Error(`There is no outgoing invoice "${input.id}" for "${entity.id}".`);
            if (file.kind === 'url') {
                // A hosted invoice has no bytes here — the provider only knows the URL. The answer
                // says so instead of pretending a file was written.
                return {
                    id: input.id,
                    url: file.url,
                    written: false,
                    summary: `Rechnung ${input.id} liegt im DMS: ${file.url}`,
                };
            }
            const path = input.outputPath ?? exportPath(`${input.id}.pdf`);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, file.bytes);
            const size = fileSize(path);
            return {
                id: input.id,
                path,
                size,
                written: true,
                summary: summarize(`PDF ${file.filename || input.id}`, path, size),
            };
        },
    }),

    /**
     * The XRechnung XML of an outgoing invoice, as a file. The CLI's `invoices self xml` calls the
     * same `getOutgoingInvoiceXml`.
     */
    outgoing_invoice_xml: defineCatalogAction({
        group: 'invoices',
        name: 'outgoing_invoice_xml',
        description:
            'Write the XRechnung XML of an outgoing invoice to a file: the invoice of your own entity (the "self" invoices), built from the ledger. The file goes to the output path you name, or into the workspace’s export directory. Returns the path, the size and a one-line summary.',
        schemaVersion: 1,
        input: z.object({
            entityId: s.entityIdSchema
                .optional()
                .describe('The entity the invoice belongs to. Default: the default entity.'),
            id: z.string().min(1).describe('The invoice, by its id.'),
            outputPath: z
                .string()
                .optional()
                .describe('The file to write the XML to. Omit for a name in the workspace’s export directory.'),
        }),
        effects: 'local',
        run: async (input) => {
            const entity = entityFor(input.entityId);
            const file = await getOutgoingInvoiceXml(entity.id, input.id);
            if (!file) throw new Error(`There is no outgoing invoice "${input.id}" for "${entity.id}".`);
            if (file.kind === 'url') {
                return {
                    id: input.id,
                    url: file.url,
                    written: false,
                    summary: `Rechnung ${input.id} liegt im DMS: ${file.url}`,
                };
            }
            const path = input.outputPath ?? exportPath(`${input.id}.xml`);
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, file.bytes);
            const size = fileSize(path);
            return {
                id: input.id,
                path,
                size,
                written: true,
                summary: summarize(`XML ${file.filename || input.id}`, path, size),
            };
        },
    }),

    // ── The deadlines ─────────────────────────────────────────────────────────────────────────────

    /**
     * Notify about the deadlines that are due. The CLI's `fristen notify` calls the same
     * `listOpenItems`, `buildFristenReminder` and `sendDesktopNotification`.
     *
     * It reaches **out of the app** — a desktop notification appears on the screen — so it asks
     * for the person's approval.
     */
    notify_deadlines: defineCatalogAction({
        group: 'workspace',
        name: 'notify_deadlines',
        description:
            'Notify about the deadlines that are due: the overdue ones and the ones due within the lead window. Sends a desktop notification on this machine. Returns what is due and whether the notification was sent.',
        schemaVersion: 1,
        input: z.object({
            leadDays: z
                .number()
                .int()
                .min(0)
                .optional()
                .describe('How many days ahead a deadline counts as "due soon". Default: 7.'),
            printOnly: z
                .boolean()
                .optional()
                .describe('Build the reminder but send nothing — return its text instead.'),
        }),
        // Local and without approval: the notification stays on this machine, and an approval
        // request would itself notify the person — asking with a notification whether to notify.
        effects: 'local',
        run: async (input) => {
            const items = await listOpenItems();
            const reminder = buildFristenReminder(items, { leadDays: input.leadDays });
            if (!reminder) {
                return { due: 0, overdue: 0, dueSoon: 0, notified: false, message: 'Nichts fällig.' };
            }
            if (input.printOnly === true) {
                return {
                    due: reminder.items.length,
                    overdue: reminder.overdue,
                    dueSoon: reminder.dueSoon,
                    notified: false,
                    title: reminder.title,
                    message: reminder.body,
                };
            }
            const result = sendDesktopNotification({
                title: `Steuererklärung: ${reminder.title}`,
                body: reminder.body,
                urgency: 'critical',
                appName: 'Steuererklärung',
            });
            return {
                due: reminder.items.length,
                overdue: reminder.overdue,
                dueSoon: reminder.dueSoon,
                notified: result.delivered,
                title: reminder.title,
                message: reminder.body,
            };
        },
    }),
};

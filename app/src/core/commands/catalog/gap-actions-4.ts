/**
 * The catalog actions that began as CLI commands without one (issue #304): the archive key, the keyring
 * entries, the ERiC installation, the Kontoabfrage, the calendar feeds and the reminders.
 *
 * ## Rules this file keeps
 *
 *   - A secret is a FIELD (`passphrase`, `password`, `pin`), never a prompt inside the action. The
 *     action does no terminal I/O; the CLI frontend reads the secret.
 *   - The action calls the same core function as the desktop. The few lines that were
 *     frontend logic (the ERiC smoke test, the Kontoabfrage flow) live here as functions with
 *     injectable dependencies, so a test runs them without ERiC, the keyring or the network.
 *   - Person-only: the archive key, the keyring entries and the ERiC
 *     installation are the person's own.
 */

import { writeFileSync } from 'node:fs';

import { z } from 'zod';

import { configuredBackupRoot } from '../../actions/backup.ts';
import { initArchiveKey, rotateArchiveKey, type KeyResult } from '../../archive/key.ts';
import { generatePassphrase } from '../../archive/passphrase.ts';
import { loadManifest } from '../../config/manifest.ts';
import { defaultEntityFor } from '../../config/entities.ts';
import { loadPaperlessConfig, resolveEntityElster } from '../../config/index.ts';
import { getEricStatus, parseEricVersion, applyEricHome } from '../../actions/elster/eric-status.ts';
import { ericVersionLabel, ericWarningText, outdatedWarning } from '../../actions/elster/eric-warnings.ts';
import { buildKontoabfrageEds, KONTOABFRAGE_DATENART_VERSION } from '../../elster/kontoabfrage-xml.ts';
import type { KontoabfrageQuery, KontoabfrageSteuerart } from '../../elster/kontoabfrage-xml.ts';
import { fehlendeAnmeldungen, parseKontoabfrage } from '../../elster/kontoabfrage-parse.ts';
import { clearPinFromKeyring, resolveElsterPin, storePinInKeyring } from '../../elster/pin.ts';
import { listOpenItems } from '../../actions/fristen.ts';
import { listFilingEvents } from '../../actions/filing-events.ts';
import { buildFristenIcsEvents, buildTaxIcsEvents } from '../../actions/fristen-reminder.ts';
import { listSteuertermine } from '../../actions/steuertermine.ts';
import { listOffeneSteuerzahlungen } from '../../actions/steuerzahlungen.ts';
import { buildIcs } from '../../actions/ics.ts';
import { UMSATZ_FORMATS, buildUmsatzAufstellung, writeUmsatzAufstellung } from '../../actions/umsatz-aufstellung.ts';
import { recurringDashboard, recurringIcs } from '../../actions/recurring-invoices.ts';
import { buildReminder } from '../../invoices/recurring.ts';
import { storeMailEingangPassword } from '../../mail/mail-eingang-secret.ts';
import { sendDesktopNotification, type NotificationResult } from '../../notify/desktop.ts';
import { devicesDir } from '../../devices/files.ts';
import { readSyncProgress } from '../../vault/progress.ts';
import { REDACTED } from '../execute.ts';
import { defineCatalogAction } from './group.ts';

/**
 * What the ERiC-dependent actions call — a test swaps it so no native library loads.
 *
 * `status` and `apply` belong to the ERiC probe of `read_eric_status`; `account` belongs to the
 * Kontoabfrage (`query_tax_account`), which validates and sends the request through the same
 * native binding.
 */
export const ericDeps: {
    status: typeof getEricStatus;
    apply: typeof applyEricHome;
    account: () => Promise<KontoabfrageEric>;
} = {
    status: getEricStatus,
    apply: applyEricHome,
    account: realEric,
};

/**
 * The ERiC that would be used for an entity: its version in both numberings, its folder and whether it
 * looks out of date. The folder the entity points at is applied first, so the answer is about the ERiC
 * that would really run.
 */
async function ericStatusOf(entityId: string) {
    const config = resolveEntityElster(entityId);
    if (config) ericDeps.apply(config);
    const { plugins: _plugins, warnings, ...status } = await ericDeps.status();
    return { ...status, label: ericVersionLabel(status.version), warnings: warnings.map(ericWarningText) };
}

function defaultEntityId(): string {
    const entity = defaultEntityFor(loadManifest());
    if (!entity) throw new Error('The manifest has no entity to act on.');
    return entity.id;
}

/** The keystore this entity signs with — the key a stored PIN hangs on. */
function keystoreFor(entity: string): string {
    const config = resolveEntityElster(entity);
    if (!config) throw new Error(`Entity '${entity}' has no ELSTER config.`);
    if (!config.keystore_path) throw new Error(`Entity '${entity}' has no keystore_path in its config.`);
    return config.keystore_path;
}

/** UTC instant as an iCalendar DTSTAMP (YYYYMMDDTHHMMSSZ). */
function icsStamp(): string {
    return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
}

const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ── The archive key: the answer carries the identity once, the journal never keeps it ──────────

/** The journal's copy of a key answer: the identity and a generated passphrase are replaced. */
export function keyJournalAnswer(answer: unknown): unknown {
    if (answer === null || typeof answer !== 'object') return answer;
    const copy: Record<string, unknown> = { ...(answer as Record<string, unknown>) };
    if ('identity' in copy) copy.identity = REDACTED;
    if ('generatedPassphrase' in copy) copy.generatedPassphrase = REDACTED;
    return copy;
}

// ── The Kontoabfrage ───────────────────────────────────────────────────────────────────────────

/**
 * What the query says when no store holds a PIN.
 *
 * The message names the ONE way that is meant for the person (`manage_elster_pin` — the PIN stays
 * in the OS keyring) and the one for a shell (ELSTER_PIN). It never mentions the argument: the
 * agent's tool has no such field, and the person at the CLI gets the same message when the PIN
 * is not stored — the CLI's own `--stdin` is the way for the person to pass one.
 */
export const NO_PIN_STORED =
    'No ELSTER PIN stored: the person must store one first — `manage_elster_pin` (the PIN stays in the OS keyring) — or set ELSTER_PIN. The query is never sent without a PIN, and it is never asked for.';

export interface KontoabfrageInput {
    entityId: string;
    steuerart?: KontoabfrageSteuerart;
    jahr?: number;
    pin?: string;
    keystorePath?: string;
    check?: boolean;
}

/** The two ERiC calls the Kontoabfrage makes. */
export interface KontoabfrageEric {
    validateXml(xml: string, datenart: string): { returnCode: number; fehler?: string; hinweise?: string };
    sendXml(
        xml: string,
        datenart: string,
        opts: { keystorePath: string; pin: string; allowLive: boolean },
    ): { ok: boolean; returnCode: number; serverantwortXml?: string; rueckgabeXml?: string };
}

async function realEric(): Promise<KontoabfrageEric> {
    const eric = await import('@steuererklaerung/eric');
    return { validateXml: eric.validateXml, sendXml: eric.sendXml } as unknown as KontoabfrageEric;
}

/**
 * Ask the Finanzamt what it has on record. `check` (or no PIN anywhere) validates the request
 * locally and sends nothing. A failed query throws with the server's own words.
 *
 * ## The PIN comes from a STORE, never from an agent
 *
 * The action's tool for an agent (`agentOmitsSecrets`) carries no `pin` and no `keystorePath`:
 * the PIN is a secret, and the certificate file is the person's own — an agent that named one
 * would point the query at a certificate it picked. So the PIN comes from `ELSTER_PIN` or the
 * OS keyring, and when no store holds one the action REFUSES with the way to fill it. It never
 * prompts: a tool call has no terminal.
 *
 * The person at the CLI may still pass the PIN — hidden, or over `--stdin`. That is the same
 * input field; the difference is who may fill it.
 */
export async function queryTaxAccount(input: KontoabfrageInput, eric?: KontoabfrageEric) {
    const config = resolveEntityElster(input.entityId);
    if (!config) throw new Error(`Entity '${input.entityId}' has no ELSTER config.`);

    let query: KontoabfrageQuery = { art: 'O' };
    if (input.jahr != null) {
        if (!input.steuerart) throw new Error('jahr needs steuerart (for example USt).');
        query = { art: 'ZS', steuerart: input.steuerart, zeitraum: input.jahr };
    }
    const xml = buildKontoabfrageEds(config, query);
    const api = eric ?? (await ericDeps.account());

    const validation = api.validateXml(xml, KONTOABFRAGE_DATENART_VERSION);
    if (validation.returnCode !== 0) {
        throw new Error(
            `ERiC rejects the request (rc=${validation.returnCode}). ${validation.fehler || validation.hinweise || ''}`.trim(),
        );
    }

    const keystore = input.keystorePath?.trim() || config.keystore_path || '';
    let resolved: { pin: string; source: string } | undefined;
    try {
        resolved = resolveElsterPin(input.pin, keystore);
    } catch {
        resolved = undefined;
    }
    if (input.check === true) {
        return {
            sent: false,
            valid: true,
            query: query.art,
            pinFound: !!resolved,
            pinSource: resolved?.source ?? null,
        };
    }
    // No PIN anywhere and no dry run: the query cannot be signed. It refuses with the way to
    // store one — it never asks for it, because a tool call has no terminal to ask on.
    if (!resolved) throw new Error(NO_PIN_STORED);
    if (!keystore) throw new Error('No certificate: pass keystorePath or set keystore_path in the config.');

    // `allowLive` is the normal case for a QUERY: the guard exists so a declaration cannot reach the
    // live system by accident. A Kontoabfrage files nothing; and a Testmerker would ask the test
    // system about a fictional account.
    const result = api.sendXml(xml, KONTOABFRAGE_DATENART_VERSION, {
        keystorePath: keystore,
        pin: resolved.pin,
        allowLive: true,
    });
    if (!result.ok) {
        const answer = result.serverantwortXml || result.rueckgabeXml || '';
        const texts = [...answer.matchAll(/<(?:\w+:)?Text>([^<]+)<\/(?:\w+:)?Text>/g)].map((m) => m[1].trim());
        const detail =
            texts.length > 0
                ? `\nServer answer:\n${texts.map((t) => `  ${t}`).join('\n')}`
                : answer
                  ? `\nServer answer (raw):\n${answer.slice(0, 1500)}`
                  : '';
        throw new Error(`The query failed (rc=${result.returnCode}).${detail}`);
    }
    const parsed = parseKontoabfrage(result.serverantwortXml ?? '');
    return { sent: true, ...parsed, fehlendeAnmeldungen: fehlendeAnmeldungen(parsed) };
}

// ── The ERiC setup ─────────────────────────────────────────────────────────────────────────────

/** The ERiC calls of the setup and its smoke test. */
export interface EricSetupApi {
    runSetup(): { ok: boolean; missing: string[]; runtimeDir: string; pluginCount: number };
    initializeEric(): unknown;
    getVersion(): string;
    shutdownEric(): unknown;
}

async function realSetupApi(): Promise<EricSetupApi> {
    return (await import('@steuererklaerung/eric')) as unknown as EricSetupApi;
}

/** Unpack ERiC, verify it and run a smoke test (initialise, read the version, shut down). */
export async function setupEric(api?: EricSetupApi) {
    const eric = api ?? (await realSetupApi());
    const result = eric.runSetup();
    if (!result.ok) throw new Error(`Setup failed. Missing files: ${result.missing.join(', ')}`);
    eric.initializeEric();
    const version = eric.getVersion();
    eric.shutdownEric();
    const outdated = outdatedWarning(parseEricVersion(version));
    return {
        ok: true,
        runtimeDir: result.runtimeDir,
        pluginCount: result.pluginCount,
        version,
        warning: outdated ? ericWarningText(outdated) : null,
    };
}

// ── The recurring-invoice reminder ─────────────────────────────────────────────────────────────

export interface RecurringNotifyInput {
    entityId?: string;
    today?: string;
    leadDays?: number;
    printOnly?: boolean;
}

/** Remind about due recurring invoices; an undelivered notification THROWS with its own text. */
export async function notifyRecurringInvoices(
    input: RecurringNotifyInput,
    send: (n: Parameters<typeof sendDesktopNotification>[0]) => NotificationResult = sendDesktopNotification,
) {
    const entries = await recurringDashboard({
        entityId: input.entityId,
        today: input.today,
        leadDays: input.leadDays,
        actionableOnly: true,
    });
    const reminder = buildReminder(entries);
    if (!reminder) return { due: 0, notified: false, message: 'Nothing due.' };
    if (input.printOnly === true) {
        return { due: reminder.entries.length, notified: false, message: `${reminder.title}\n${reminder.body}` };
    }
    const result = send({
        title: `Steuererklärung: ${reminder.title}`,
        body: `${reminder.body}\n\nCreate:  steuer create_recurring_invoice_draft --id <id>`,
        urgency: 'critical',
        appName: 'Steuererklärung',
        icon: 'x-office-spreadsheet',
    });
    // An undelivered reminder must not look like a quiet "nothing due".
    if (!result.delivered) {
        throw new Error(
            `${reminder.title}\n${reminder.body}\n\nThe notification did not go out (${result.reason}): ${result.detail}`,
        );
    }
    return { due: reminder.entries.length, notified: true, message: reminder.title };
}

export function listGapActions4() {
    return Object.values(GAP_ACTIONS_4);
}

const GAP_ACTIONS_4 = {
    // ── The archive key ───────────────────────────────────────────────────────────────────────

    init_archive_key: defineCatalogAction({
        group: 'workspace',
        name: 'init_archive_key',
        description:
            'Create the archive key that encrypts the backups: a post-quantum identity, a passphrase-protected identity file next to the backups and the recipient in the settings. Without a passphrase one of six random words is generated and returned once. The answer carries the identity for the recovery sheet — it is never journaled.',
        schemaVersion: 1,
        input: z.object({
            dir: z.string().min(1).optional().describe('The backup folder. Omit for the configured one.'),
            keyring: z.boolean().optional().describe('Also keep a copy of the identity in the OS keyring.'),
            passphrase: z
                .string()
                .optional()
                .describe('The passphrase of the identity file. Omit to have six random words generated.'),
        }),
        personOnly: true,
        personOnlyReason:
            "The archive key opens every backup of the person's books. Creating it hands out the identity and a passphrase — only the person holds those.",
        terminalOnly: true,
        effects: 'external',
        onCopy: 'here',
        journalAnswer: keyJournalAnswer,
        run: async (input) => {
            const generated = !input.passphrase;
            const passphrase = input.passphrase || generatePassphrase();
            const result: KeyResult = await initArchiveKey({
                root: input.dir ?? configuredBackupRoot(),
                passphrase,
                keyring: input.keyring === true,
            });
            return generated ? { ...result, generatedPassphrase: passphrase } : result;
        },
    }),

    rotate_archive_key: defineCatalogAction({
        group: 'workspace',
        name: 'rotate_archive_key',
        description:
            'Make a new archive key for new backups. The old identities stay in the identity file, so every older backup still opens. Needs the passphrase of the identity file. The answer carries the new identity for the recovery sheet — it is never journaled.',
        schemaVersion: 1,
        input: z.object({
            dir: z.string().min(1).optional().describe('The backup folder. Omit for the configured one.'),
            keyring: z.boolean().optional().describe('Keep a copy of the identities in the OS keyring.'),
            passphrase: z.string().min(1).describe('The passphrase of the identity file.'),
        }),
        personOnly: true,
        personOnlyReason:
            "It replaces the key new backups are encrypted to and hands out the new identity — the person's own secret.",
        terminalOnly: true,
        effects: 'external',
        onCopy: 'here',
        journalAnswer: keyJournalAnswer,
        run: (input) =>
            rotateArchiveKey({
                root: input.dir ?? configuredBackupRoot(),
                passphrase: input.passphrase,
                keyring: input.keyring === true,
            }),
    }),

    // ── The keyring ───────────────────────────────────────────────────────────────────────────

    save_mailbox_password: defineCatalogAction({
        group: 'workspace',
        name: 'save_mailbox_password',
        description:
            'Store the mailbox password of an entity in the OS keyring. The password is read from the terminal or from standard input, never from an argument. Person-only: it is the person’s own credential.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .min(1)
                .optional()
                .describe('The entity (workspace) the mailbox belongs to. Omit for the default entity.'),
            password: z.string().min(1).describe('The mailbox password.'),
        }),
        personOnly: true,
        personOnlyReason: "The mailbox password is the person's own credential — only they put it into their keyring.",
        effects: 'local',
        idempotent: true,
        run: (input) => {
            const entityId = input.entityId ?? defaultEntityId();
            if (!storeMailEingangPassword(entityId, input.password)) {
                throw new Error('The keyring could not be reached (is there one on this system, is it unlocked?).');
            }
            return { entityId, stored: true };
        },
    }),

    read_eric_status: defineCatalogAction({
        group: 'elster',
        name: 'read_eric_status',
        description:
            'The ERiC library in use: whether it loads (`available`), its version, its folder and where that folder comes from, the missing files and what looks out of date (`warnings`). A device without ERiC answers with the one of its main device. Read-only.',
        schemaVersion: 1,
        input: z.object({
            entityId: z
                .string()
                .min(1)
                .optional()
                .describe('The entity (workspace) whose ERiC folder counts. Omit for the default entity.'),
        }),
        effects: 'read',
        network: false,
        onCopy: 'live',
        // Without a connection the answer about this device is still an answer.
        answersHere: async (input) =>
            !readSyncProgress(devicesDir())?.source ||
            (await ericStatusOf(input.entityId ?? defaultEntityId())).available,
        run: (input) => ericStatusOf(input.entityId ?? defaultEntityId()),
    }),

    manage_elster_pin: defineCatalogAction({
        group: 'elster',
        name: 'manage_elster_pin',
        description:
            'Store the ELSTER certificate PIN of an entity in the OS keyring (operation store, the default), remove it (clear) or say whether one is available (status). The PIN is read from the terminal or from standard input, never from an argument.',
        schemaVersion: 2,
        input: z.object({
            entityId: z.string().min(1).describe('The entity (workspace) whose certificate the PIN belongs to.'),
            operation: z.enum(['store', 'clear', 'status']).optional().describe('store (default), clear or status.'),
            pin: z.string().optional().describe('The certificate PIN. Needed for store only.'),
        }),
        personOnly: true,
        personOnlyReason:
            "The certificate PIN is the person's own secret — only they put it into, or take it out of, their keyring.",
        effects: 'local',
        run: (input) => {
            const keystore = keystoreFor(input.entityId);
            const operation = input.operation ?? 'store';
            if (operation === 'clear') {
                clearPinFromKeyring(keystore);
                return { entityId: input.entityId, cleared: true };
            }
            if (operation === 'status') {
                try {
                    const { source } = resolveElsterPin(undefined, keystore);
                    return { entityId: input.entityId, available: true, source };
                } catch {
                    return { entityId: input.entityId, available: false, source: null };
                }
            }
            const pin = input.pin?.trim();
            if (!pin) throw new Error('No PIN given — nothing stored. Pass it with --stdin pin.');
            storePinInKeyring(keystore, pin);
            return { entityId: input.entityId, stored: true };
        },
    }),

    // ── ELSTER ────────────────────────────────────────────────────────────────────────────────

    query_tax_account: defineCatalogAction({
        group: 'elster',
        name: 'query_tax_account',
        description:
            'Ask the tax office what it has on record for the entity: the open items, or the assessments of one year for one tax type. The PIN comes from the store the person filled (ELSTER_PIN or the keyring); without one the action refuses. With check the request is only validated locally.',
        schemaVersion: 2,
        input: z.object({
            entityId: z.string().min(1).describe('The entity (workspace) whose Steuernummer is asked about.'),
            steuerart: z
                .enum(['ESt', 'GewSt', 'KapESt', 'KSt', 'LSt', 'USt', 'ZaSt'])
                .optional()
                .describe('The tax type — together with jahr an assessment query.'),
            jahr: z.number().int().optional().describe('The year of the assessments. Omit for the open items.'),
            pin: z.string().optional().describe('The certificate PIN. Omit to use ELSTER_PIN or the keyring.'),
            keystorePath: z.string().optional().describe('The certificate file. Omit for the entity’s own.'),
            check: z.boolean().optional().describe('Validate locally only; send nothing.'),
        }),
        // An agent may ask — but its tool carries NO pin and NO keystorePath: the PIN comes from
        // the store the person filled, and the certificate is the person's own.
        agentOmitsSecrets: true,
        agentOmittedFields: ['keystorePath'],
        // It asks the tax office and files nothing, so it also runs at `read-only`.
        effects: 'read',
        network: true,
        requiresCapability: 'taxFiling',
        // The certificate and the PIN are on the main device, unless the person gives their own here.
        onCopy: 'live',
        answersHere: (input) => !!(input.pin || input.keystorePath),
        run: (input) => queryTaxAccount(input),
    }),

    setup_eric: defineCatalogAction({
        group: 'elster',
        name: 'setup_eric',
        description:
            'Unpack the ERiC runtime from its JAR, verify the installation and run a smoke test. Returns the runtime folder, the plugin count and the ERiC version.',
        schemaVersion: 1,
        input: z.object({}),
        personOnly: true,
        personOnlyReason:
            "It unpacks and runs the ERiC that will sign with the person's certificate — foreign code on the person's signing path.",
        effects: 'external',
        run: () => setupEric(),
    }),

    // ── The calendar feeds and the reminder ───────────────────────────────────────────────────

    write_deadlines_ics: defineCatalogAction({
        group: 'workspace',
        name: 'write_deadlines_ics',
        description:
            'Write the open items that have a due date as a subscribable iCalendar feed (VEVENT with a VALARM) to a file. Returns the path and the number of events.',
        schemaVersion: 1,
        input: z.object({
            out: z.string().min(1).describe('The file to write (.ics). An existing file is replaced.'),
            includeTaxDates: z
                .boolean()
                .optional()
                .describe(
                    'Also write the tax returns that are not filed yet, the filed amounts that are not paid yet and the open letters and notices from the tax office.',
                ),
        }),
        effects: 'local',
        onCopy: 'here',
        approval: true,
        approvalReason: 'It writes a file at a path the caller names, replacing what is there.',
        run: async (input) => {
            const events = buildFristenIcsEvents(await listOpenItems());
            if (input.includeTaxDates) {
                events.push(
                    ...buildTaxIcsEvents(
                        listSteuertermine(),
                        listOffeneSteuerzahlungen(),
                        listFilingEvents({ open: true }),
                    ),
                );
            }
            writeFileSync(input.out, buildIcs(events, { dtstamp: icsStamp(), calName: 'Fristen-Wächter' }));
            return { written: input.out, events: events.length };
        },
    }),

    /**
     * The revenue listing of `build_revenue_listing` as a file. The answer repeats the total and the
     * coverage warning: the file goes to an office, and a short figure must not leave unseen.
     */
    write_revenue_listing: defineCatalogAction({
        group: 'workspace',
        name: 'write_revenue_listing',
        description:
            'Write the revenue listing (Umsatzaufstellung) of an entity and year to a file: the PDF is the attachment for a tax office, the CSV is for checking it. Returns the path, the size, the number of rows, the net total and a warning when the bookings do not cover the whole year. To get the listing as data, use build_revenue_listing.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().min(1).describe('The entity the listing is about, by its id.'),
            year: z.number().int().min(1990).max(2100).describe('The year the listing is about, e.g. 2025.'),
            format: z.enum(UMSATZ_FORMATS).describe('The file format.'),
            out: z.string().min(1).describe('The file to write. An existing file is replaced.'),
        }),
        effects: 'local',
        onCopy: 'here',
        approval: true,
        approvalReason: 'It writes a file at a path the caller names, replacing what is there.',
        run: async (input) => {
            const report = await buildUmsatzAufstellung(loadPaperlessConfig(), {
                entityId: input.entityId,
                year: input.year,
            });
            const { bytes } = await writeUmsatzAufstellung(report, input.format, input.out);
            return {
                written: input.out,
                bytes,
                rows: report.rows.length,
                totalNet: report.totalNet,
                warning: report.coverage.warning,
            };
        },
    }),

    write_recurring_invoices_ics: defineCatalogAction({
        group: 'invoices',
        name: 'write_recurring_invoices_ics',
        description:
            'Render a subscribable iCalendar feed of reminders for all active recurring-invoice schedules. With out the feed is written to that file and its path and size come back; without it the iCalendar text is returned and nothing is written.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().min(1).optional().describe('Restrict to one entity. Omit for all.'),
            today: dateField.optional().describe('The reference date, YYYY-MM-DD. Default: today.'),
            leadDays: z.number().int().min(0).optional().describe('Override the per-schedule alarm lead, in days.'),
            out: z.string().min(1).optional().describe('The file to write (.ics). Omit to get the text back.'),
        }),
        effects: 'local',
        onCopy: 'here',
        approval: true,
        approvalReason: 'It can write a file at a path the caller names, replacing what is there.',
        run: (input) => {
            const ics = recurringIcs({ entityId: input.entityId, today: input.today, leadDays: input.leadDays });
            if (input.out) {
                writeFileSync(input.out, ics);
                return { written: input.out, bytes: ics.length };
            }
            return { ics };
        },
    }),

    notify_recurring_invoices: defineCatalogAction({
        group: 'invoices',
        name: 'notify_recurring_invoices',
        description:
            'Remind about the recurring invoices that are overdue or due soon with a desktop notification on this machine. Returns how many are due and whether the notification went out; an undelivered one fails with its text.',
        schemaVersion: 1,
        input: z.object({
            entityId: z.string().min(1).optional().describe('Restrict to one entity. Omit for all.'),
            today: dateField.optional().describe('The reference date, YYYY-MM-DD. Default: today.'),
            leadDays: z
                .number()
                .int()
                .min(0)
                .optional()
                .describe('The due-soon window in days (overrides per schedule).'),
            printOnly: z.boolean().optional().describe('Build the reminder but notify nobody — return its text.'),
        }),
        // Like notify_deadlines: the notification stays on this machine.
        effects: 'local',
        onCopy: 'here',
        run: (input) => notifyRecurringInvoices(input),
    }),
};

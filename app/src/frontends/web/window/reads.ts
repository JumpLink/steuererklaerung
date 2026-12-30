/**
 * The reads a browser may ask for, each with the arguments it takes. What is not here does not exist for the
 * browser; a new read of `desktop/read/queries.ts` does not compile until it has its line.
 *
 * An entity crosses as its id. The server answers with the entity as it knows it, never as the page describes it.
 */

import { z } from 'zod';

import type { queries } from '../../desktop/read/queries.ts';

/** Stands for the entity the server looks up by the id the page names. */
export const entity = z.string().min(1).max(200);

const id = z.string().min(1).max(500);
const text = z.string().max(2000);
const year = z.number().int().min(1990).max(2200);
const ids = z.array(id).max(20_000);
/** An object the page got from the core and hands back. The core only computes with it. */
const given = z.looseObject({});

const ofEntity = [entity] as const;
const ofYear = [entity, year] as const;
const ofId = [id] as const;
const ofTwoIds = [id, id] as const;

export const WEB_READS = {
    absenden: [entity, year, z.array(given).max(100)],
    accountTargets: [text.optional()],
    appState: [],
    archiveDocuments: [id, text],
    aufteilung: [entity, year, id],
    auswertungen: ofYear,
    backupSettings: [],
    belegEingang: ofYear,
    bookingDecision: [entity, year, id, z.number().int().nullable()],
    claims: ofId,
    connections: [],
    contacts: ofId,
    contract: ofId,
    contractAccounts: ofId,
    contractDeadlinesIcs: ofId,
    contracts: ofId,
    devices: [],
    documentFile: [entity, id],
    documents: ofYear,
    entityNames: [ids],
    entitySetupForm: [],
    enrichedTransactions: ofYear,
    ericCard: [id.nullable(), z.enum(['files', 'library', 'again'])],
    erstattungFrage: [entity, year, id],
    euerCategories: ofYear,
    figureExplanation: [entity, year, z.union([text, given])],
    filingChoices: [],
    freiVerfuegbar: ofYear,
    fristen: [],
    home: ofYear,
    invoice: ofTwoIds,
    invoiceDetail: ofTwoIds,
    invoiceDoppelzahlung: ofTwoIds,
    invoiceForm: [id, id.nullable()],
    invoiceMailSetup: [id, z.strictObject({ invoiceId: id, invoiceNumber: text.nullable() }), text.nullable(), text],
    invoiceMails: [id, z.object({ id, number: text.nullable() })],
    invoicePdf: ofTwoIds,
    invoiceProject: ofTwoIds,
    invoiceXml: ofTwoIds,
    invoices: ofId,
    invoicesOverview: ofId,
    invoicesPage: ofId,
    laufendeKosten: ofEntity,
    linkCandidates: [id, z.strictObject({ transactionId: id.optional(), documentId: id.optional() })],
    linkableDocuments: [id, text],
    lockedYears: ofId,
    mailbox: ofId,
    manifestRevision: [],
    messageFilings: [],
    offeneBelege: ofYear,
    openInvoices: [id, z.string().max(500)],
    openProjectTime: [id, id, id.optional()],
    openReceivables: ofId,
    paperlessReady: [],
    paperlessUrl: ofId,
    paperlessZuordnung: [id, z.number().int()],
    paymentCandidates: ofTwoIds,
    prefilledData: [id, z.number().int()],
    privacyNotice: [],
    projectTimeDraft: [
        id,
        z.object({ id, name: text }),
        z.strictObject({
            grouping: z.enum(['task', 'gesamt']),
            hourlyRate: z.number().nullish(),
            vatRate: z.number(),
            entryIds: ids.optional(),
            exceptInvoiceId: id.optional(),
        }),
    ],
    projektAnsicht: ofYear,
    projektDanach: [entity, year, ids, z.number().int().optional()],
    projektRegelVorschau: [entity, year, ids, id, z.strictObject({ muster: text.optional() }).optional()],
    pruefblatt: [entity, year, z.enum(['est', 'euer', 'uste', 'gewst', 'feststellung'])],
    projects: ofId,
    receiptSuggestion: [entity, id],
    recurring: ofId,
    refundCandidates: [id, z.number()],
    regelAusAuswahl: [
        entity,
        year,
        ids,
        z.strictObject({ muster: text.optional(), kategorie: text.optional() }).optional(),
    ],
    scheduleForm: [id, id.nullable()],
    settings: ofId,
    steuer: ofYear,
    steuererklaerung: ofYear,
    steuerkonto: ofYear,
    storedEntityConfig: ofId,
    taxOfficeMessage: ofId,
    taxNumberCheck: [text],
    time: ofId,
    transaktionen: ofYear,
    ustva: ofYear,
    ustvaPortalXml: [id, year, text.optional()],
    ustvaQuarterXml: [entity, year, z.number().int().min(1).max(4), given],
    vorAbgabeHinweise: [
        entity,
        year,
        z
            .strictObject({
                today: z.iso.date().optional(),
                alle: z.boolean().optional(),
                forderungen: given.optional(),
            })
            .optional(),
    ],
    workspace: [],
    zuPruefen: ofYear,
} satisfies Record<keyof typeof queries, readonly z.ZodType[]>;

export type WebRead = keyof typeof WEB_READS;

export const isWebRead = (name: string): name is WebRead => Object.hasOwn(WEB_READS, name);

/** Whether the first argument of a read is an entity, which crosses as its id. */
export const takesEntity = (name: WebRead): boolean => (WEB_READS[name] as readonly z.ZodType[])[0] === entity;

/** The arguments as the read takes them, or a `TypeError` that names the first one that does not fit. */
export function readArguments(name: WebRead, args: unknown): unknown[] {
    const wanted: readonly z.ZodType[] = WEB_READS[name];
    if (!Array.isArray(args) || args.length > wanted.length) throw new TypeError(`${name}: wrong arguments.`);
    return wanted.slice(0, Math.max(args.length, requiredCount(wanted))).map((schema, i) => {
        const parsed = schema.safeParse(args[i]);
        if (!parsed.success) throw new TypeError(`${name}: argument ${i + 1} does not fit.`);
        return parsed.data;
    });
}

const requiredCount = (wanted: readonly z.ZodType[]): number =>
    wanted.map((schema) => schema.safeParse(undefined).success).lastIndexOf(false) + 1;

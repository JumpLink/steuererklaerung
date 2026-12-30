/**
 * Everything a page may ask the core for, as plain functions of a session.
 *
 * {@link queries} at the end is the list: a read a view needs is added there, and `reads` offers it under
 * the same name with the same arguments, minus the session. A view never calls a presenter itself, so the
 * same view also runs where the core is not in its process.
 *
 * Nothing here knows about workers: the worker (read.worker.ts) calls these with its own session, and
 * the tests call them with a test session — the same functions, so what runs in the worker is what is
 * tested. Each one is a page's whole load (store reads + aggregation), which is what stalled the
 * main loop when it ran inline.
 */

import { loadHome } from '../../../core/presenters/home.ts';
import { loadFreiVerfuegbar } from '../../../core/presenters/frei-verfuegbar.ts';
import type { PresenterSession } from '../../../core/presenters/session.ts';
import type { EntityModel } from '../../../core/presenters/workspace.ts';
import type { FreiVerfuegbarModel } from '../../../core/elster/frei-verfuegbar.ts';
import { loadAuswertungen, type AuswertungenData } from '../../../core/presenters/auswertungen.ts';
import { loadEnrichedTransactions, loadRawTransactions } from '../../../core/presenters/buchungen.ts';
import { loadProjektAnsicht, projektDanach, projektRegelVorschau } from '../../../core/presenters/projekt.ts';
import { aufteilungAnsicht } from '../../../core/presenters/aufteilung.ts';
import { erstattungFrage } from '../../../core/presenters/erstattungen.ts';
import { loadLaufendeKosten } from '../../../core/presenters/laufende-kosten.ts';
import { loadZuPruefen, regelAusAuswahl } from '../../../core/presenters/zu-pruefen.ts';
import {
    loadCrossChecks,
    loadEstPdf,
    loadEuer,
    loadEuerPdf,
    loadFeststellung,
    loadFeststellungPdf,
    loadFigureExplanation,
    loadGewst,
    loadGewstPdf,
    loadSteuerkonto,
    loadTaxReturnPlan,
    loadUste,
    loadUstePdf,
    type PdfResult,
} from '../../../core/presenters/steuer.ts';
import {
    loadBelegEingang,
    loadDocuments,
    loadOffeneBelege,
    type DocumentsResult,
} from '../../../core/presenters/belege.ts';
import type { EnrichedTxData } from '../../../core/presenters/buchungen.ts';
import type { FigureExplanation, FigureRef } from '../../../core/actions/elster/explain.ts';
import { buildUstvaPortalXml } from '../../../core/actions/elster/portal-xml.ts';
import { ericPlatformSupported } from '../../../core/actions/elster/eric-status.ts';
import { buildSubmissionOverview } from '../../../core/actions/elster/submission-overview.ts';
import { filingChoices, listFilingEvents } from '../../../core/actions/filing-events.ts';
import { suggestReceiptDetails } from '../../../core/actions/receipt-text.ts';
import { loadInvoiceMailSetup } from '../../../core/actions/send-invoice-email.ts';
import {
    loadTaxOfficeMessage,
    messageFilings,
    recentTaxOfficeMessages,
} from '../../../core/presenters/tax-office-messages.ts';
import { loadPrefilledData } from '../../../core/presenters/prefilled-data.ts';
import { listOpenItems } from '../../../core/actions/fristen.ts';
import { listSteuertermine } from '../../../core/actions/steuertermine.ts';
import { validateSteuernummer } from '../../../core/actions/validate-steuernummer.ts';
import { entityNames, listOffeneSteuerzahlungen } from '../../../core/actions/steuerzahlungen.ts';
import type { SubmissionTarget } from '../../../core/elster/submission-targets.ts';
import { sendingDevice } from '../../../core/presenters/absenden.ts';
import { loadEricCard, loadPrivacyNotice } from '../../../core/presenters/eric.ts';
import { loadAccountTargets, loadConnections } from '../../../core/presenters/konten.ts';
import {
    loadBackupSettings,
    loadEntitySettings,
    loadGeneralSettings,
    loadMailboxSettings,
    loadStoredEntityConfig,
} from '../../../core/presenters/einstellungen.ts';
import { loadAppSettings, loadEntityDms, manifestRevision, paperlessReady } from '../../../core/config/index.ts';
import { loadAppFacts, loadWorkspace } from '../../../core/presenters/app-state.ts';
import { loadEntitySetupForm } from '../../../core/presenters/entity-setup.ts';
import { syncStatus } from '../../../core/vault/manage.ts';
import { loadBookingDecision, loadEuerCategories } from '../../../core/presenters/buchungsentscheidung.ts';
import { lockedYearsFor } from '../../../core/actions/entities.ts';
import { searchLinkableDocuments, suggestLinkCandidates } from '../../../core/actions/link-candidates.ts';
import { paperlessZuordnungForEntity } from '../../../core/actions/paperless/zuordnung.ts';
import { loadUstvaYear, ustvaQuarterXml } from '../../../core/presenters/ustva.ts';
import { doppelzahlungHinweisCounts } from '../../../core/actions/invoices/doppelzahlung.ts';
import { loadVorAbgabeHinweise } from '../../../core/presenters/hinweise.ts';
import { contractDeadlinesIcs } from '../../../core/actions/contracts.ts';
import { listProjects } from '../../../core/actions/projects.ts';
import { contractAccountKeys, loadContractDetail, loadContractOverview } from '../../../core/presenters/contracts.ts';
import { loadDevices } from '../../../core/presenters/devices.ts';
import { loadContacts, loadOpenReceivables } from '../../../core/presenters/kontakte.ts';
import { loadProjectsData } from '../../../core/presenters/projekte.ts';
import { loadClaimsPage } from '../../../core/presenters/forderungen.ts';
import {
    findInvoice,
    loadInvoiceDetail,
    loadInvoiceDoppelzahlung,
    loadInvoiceForm,
    loadInvoiceList,
    loadInvoiceMails,
    loadInvoicePdf,
    loadInvoiceProject,
    loadInvoicesOverviewPage,
    loadInvoicesPage,
    loadInvoiceXml,
    loadOpenInvoicesForPicker,
    loadPaymentCandidates,
    loadRecurring,
    loadRueckzahlungKandidaten,
} from '../../../core/presenters/rechnungen.ts';
import { buildProjectTimeDraft, listOpenTimeForInvoice } from '../../../core/actions/time-invoice.ts';
import { loadScheduleForm } from '../../../core/presenters/wiederkehrend.ts';
import { loadTimeView } from '../../../core/presenters/zeiten.ts';
import { abgabeWarnungen } from '../../../core/invoices/doppelzahlung-text.ts';
import { guard, guardNow } from '../worker/reply.ts';
import type {
    AbsendenData,
    AppState,
    FristenData,
    PruefblattForm,
    SettingsData,
    SteuerData,
    SteuererklaerungData,
    TransaktionenData,
} from './models.ts';

export function homeQuery(session: PresenterSession, entity: EntityModel, year: number) {
    return loadHome(session, entity, year);
}

export function freiVerfuegbarQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
): Promise<FreiVerfuegbarModel> {
    return loadFreiVerfuegbar(session, entity, { year });
}

export function auswertungenQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
): Promise<AuswertungenData> {
    return loadAuswertungen(session, entity, year);
}

/** The projects a booking may be assigned to; none when they cannot be read, which must not hide the bookings. */
function projectChoices(entityId: string): TransaktionenData['projektAuswahl'] {
    try {
        return listProjects(entityId).map(({ id, name }) => ({ id, name }));
    } catch {
        return [];
    }
}

/**
 * Transaktionen: a business entity gets the classified aggregate, a `privat` one the raw cash list.
 * The project of each expense is an extra — its failure comes back as `projekteFehler`, not as an error.
 */
export async function transaktionenQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
): Promise<TransaktionenData> {
    if (!entity.elster) return { data: loadRawTransactions(entity, year), projekte: null, projektAuswahl: [] };
    const data = await loadEnrichedTransactions(session, entity, year);
    const projektAuswahl = projectChoices(entity.id);
    try {
        return { data, projektAuswahl, projekte: await loadProjektAnsicht(session, entity, year) };
    } catch (err) {
        return {
            data,
            projektAuswahl,
            projekte: null,
            projekteFehler: err instanceof Error ? err.message : String(err),
        };
    }
}

/**
 * Steuer: the EÜR is required; the annual USt/GewSt/Feststellung derive from the same cached aggregate
 * and are optional, so a failure there resolves to null. The per-booking `detail` stays behind: the page
 * never reads it, and it is thousands of rows to clone across the thread boundary.
 */
export async function steuerQuery(session: PresenterSession, entity: EntityModel, year: number): Promise<SteuerData> {
    const full = await loadEuer(session, entity, year);
    const euer = { ...full, aggregate: { ...full.aggregate, detail: undefined } };
    const [uste, gewst, fest] = await Promise.all([
        loadUste(session, entity, year).catch(() => null),
        loadGewst(session, entity, year).catch(() => null),
        loadFeststellung(session, entity, year).catch(() => null),
    ]);
    return { euer, uste, gewst, fest };
}

/** Steuererklärung: the plan and the cross-checks, both derived from the one cached aggregate. */
export async function steuererklaerungQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
): Promise<SteuererklaerungData> {
    const plan = await loadTaxReturnPlan(session, entity, year);
    const checks = await loadCrossChecks(session, entity, year);
    return { plan, checks };
}

/**
 * Fristen: what the tax office wrote, what is open, what is due and what was filed but not paid. Every part
 * answers for itself: the open documents need Paperless, and without it the tax dates still have to show.
 */
export async function fristenQuery(): Promise<FristenData> {
    const [letters, openItems, dates, payments, messages] = await Promise.all([
        guard(async () => listFilingEvents({ open: true })),
        guard(() => listOpenItems()),
        guard(async () => listSteuertermine()),
        guard(async () => listOffeneSteuerzahlungen()),
        guard(async () => recentTaxOfficeMessages()),
    ]);
    return { letters, openItems, dates, payments, messages };
}

/** Einstellungen. The keyring and the ledger are asked for the mailbox only, and may fail without the rest. */
export async function settingsQuery(entityId: string): Promise<SettingsData> {
    const entity = await guard(async () => loadEntitySettings(entityId));
    const ownMailbox = entity.ok && entity.value.dms.type !== 'paperless';
    return {
        general: loadGeneralSettings(),
        backup: loadBackupSettings(),
        app: await guard(async () => loadAppSettings()),
        entity,
        mailbox: ownMailbox ? await guard(async () => loadMailboxSettings(entityId)) : null,
    };
}

/** Absenden: filing state per form, who sends, double-payment warnings and the findings to clear before filing. */
export async function absendenQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
    targets: readonly SubmissionTarget[],
): Promise<AbsendenData> {
    const [overview, sender] = await Promise.all([
        buildSubmissionOverview(entity.id, year, targets),
        sendingDevice(entity.id),
    ]);
    const counts = await doppelzahlungHinweisCounts(entity.id, year);
    // The findings are an extra: a failure must not hide the filing state.
    const hinweise = await loadVorAbgabeHinweise(session, entity, year).catch((err: unknown) => {
        console.error(`[app] Vor der Abgabe: ${err instanceof Error ? err.message : String(err)}`);
        return [];
    });
    return { overview, ericSupported: ericPlatformSupported(), sender, warnings: abgabeWarnungen(counts), hinweise };
}

export function figureExplanationQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
    ref: FigureRef | string,
): Promise<FigureExplanation> {
    return loadFigureExplanation(session, entity, year, ref);
}

export function enrichedTransactionsQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
): Promise<EnrichedTxData> {
    return loadEnrichedTransactions(session, entity, year);
}

export function documentsQuery(session: PresenterSession, entity: EntityModel, year: number): Promise<DocumentsResult> {
    return loadDocuments(session, entity, year);
}

const PRUEFBLATT = {
    est: loadEstPdf,
    euer: loadEuerPdf,
    uste: loadUstePdf,
    gewst: loadGewstPdf,
    feststellung: loadFeststellungPdf,
} satisfies Record<PruefblattForm, unknown>;

/** The check sheet of a form as a PDF file. */
export function pruefblattQuery(
    session: PresenterSession,
    entity: EntityModel,
    year: number,
    form: PruefblattForm,
): Promise<PdfResult> {
    return PRUEFBLATT[form](session, entity, year);
}

/** Without waiting: Android wants the window at once, and the window needs this first. */
export function appStateNow(): AppState {
    return { ...loadAppFacts(), device: guardNow(() => syncStatus()) };
}

const withoutSession = new WeakSet<object>();

/** A read of the ledger or the manifest: it has no use for the session. */
function local<Args extends unknown[], Result>(read: (...args: Args) => Result) {
    const query = (_session: PresenterSession, ...args: Args): Result => read(...args);
    withoutSession.add(query);
    return query;
}

/** Without a manifest there is no session, and only the reads that need one may fail then. */
export const needsSession = (query: object): boolean => !withoutSession.has(query);

/** The reads by name. Arguments and results are plain data: they leave the thread, or the machine. */
export const queries = {
    absenden: absendenQuery,
    accountTargets: local(loadAccountTargets),
    appState: local(appStateNow),
    archiveDocuments: local((entityId: string, query: string) =>
        searchLinkableDocuments(entityId, query, { onlyUnlinked: false, limit: 40 }),
    ),
    aufteilung: aufteilungAnsicht,
    auswertungen: auswertungenQuery,
    backupSettings: local(loadBackupSettings),
    belegEingang: loadBelegEingang,
    bookingDecision: loadBookingDecision,
    claims: local(loadClaimsPage),
    connections: local(loadConnections),
    contacts: local(loadContacts),
    contract: local((id: string) => loadContractDetail(id) ?? null),
    contractAccounts: local(contractAccountKeys),
    contractDeadlinesIcs: local((entityId: string) => contractDeadlinesIcs({ entityId })),
    contracts: local((entityId: string) => loadContractOverview({ entityId })),
    devices: local(loadDevices),
    documentFile: (session: PresenterSession, entity: EntityModel, id: string) => session.dms(entity).getFile(id),
    documents: documentsQuery,
    entityNames: local(entityNames),
    entitySetupForm: local(loadEntitySetupForm),
    enrichedTransactions: enrichedTransactionsQuery,
    ericCard: local(loadEricCard),
    erstattungFrage,
    euerCategories: loadEuerCategories,
    figureExplanation: figureExplanationQuery,
    filingChoices: local(filingChoices),
    freiVerfuegbar: freiVerfuegbarQuery,
    fristen: local(fristenQuery),
    home: homeQuery,
    invoice: local(findInvoice),
    invoiceDetail: local(loadInvoiceDetail),
    invoiceDoppelzahlung: local(loadInvoiceDoppelzahlung),
    invoiceForm: local(loadInvoiceForm),
    invoiceMailSetup: local(
        (
            entityId: string,
            ref: { invoiceId: string; invoiceNumber: string | null },
            detailEmail: string | null,
            entityName: string,
        ) => loadInvoiceMailSetup(entityId, ref, detailEmail, entityName),
    ),
    invoiceMails: local(loadInvoiceMails),
    invoicePdf: local(loadInvoicePdf),
    invoiceProject: local(loadInvoiceProject),
    invoiceXml: local(loadInvoiceXml),
    invoices: local(loadInvoiceList),
    invoicesOverview: local(loadInvoicesOverviewPage),
    invoicesPage: local(loadInvoicesPage),
    laufendeKosten: (session: PresenterSession, entity: EntityModel) => loadLaufendeKosten(session, entity),
    linkCandidates: local((entityId: string, which: { transactionId?: string; documentId?: string }) =>
        suggestLinkCandidates(entityId, which),
    ),
    linkableDocuments: local((entityId: string, query: string) =>
        searchLinkableDocuments(entityId, query, { limit: 40 }),
    ),
    lockedYears: local(lockedYearsFor),
    mailbox: local(loadMailboxSettings),
    manifestRevision: local(() => manifestRevision()),
    messageFilings: local(messageFilings),
    offeneBelege: loadOffeneBelege,
    openInvoices: local(loadOpenInvoicesForPicker),
    openProjectTime: local((entityId: string, projectId: string, exceptInvoiceId?: string) =>
        listOpenTimeForInvoice(entityId, { projectId }, exceptInvoiceId),
    ),
    openReceivables: local(loadOpenReceivables),
    paperlessReady: local(paperlessReady),
    paperlessUrl: local((entityId: string) => loadEntityDms(entityId).paperlessUrl),
    paperlessZuordnung: local(paperlessZuordnungForEntity),
    paymentCandidates: local(loadPaymentCandidates),
    prefilledData: local(loadPrefilledData),
    privacyNotice: local(loadPrivacyNotice),
    projectTimeDraft: local(buildProjectTimeDraft),
    projektAnsicht: loadProjektAnsicht,
    projektDanach,
    projektRegelVorschau,
    pruefblatt: pruefblattQuery,
    projects: local(loadProjectsData),
    receiptSuggestion: (session: PresenterSession, entity: EntityModel, id: string) =>
        suggestReceiptDetails(session.dms(entity), id),
    recurring: local((entityId: string) => loadRecurring(entityId)),
    refundCandidates: local(loadRueckzahlungKandidaten),
    regelAusAuswahl,
    scheduleForm: local(loadScheduleForm),
    settings: local(settingsQuery),
    steuer: steuerQuery,
    steuererklaerung: steuererklaerungQuery,
    steuerkonto: loadSteuerkonto,
    storedEntityConfig: local(loadStoredEntityConfig),
    taxOfficeMessage: local(loadTaxOfficeMessage),
    taxNumberCheck: local(validateSteuernummer),
    time: local(loadTimeView),
    transaktionen: transaktionenQuery,
    ustva: local(loadUstvaYear),
    ustvaPortalXml: local(buildUstvaPortalXml),
    ustvaQuarterXml: local(ustvaQuarterXml),
    vorAbgabeHinweise: loadVorAbgabeHinweise,
    workspace: local(loadWorkspace),
    zuPruefen: loadZuPruefen,
};

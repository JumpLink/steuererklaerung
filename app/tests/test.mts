// Test entry: aggregates every *.test.ts suite (each a default-exported async
// fn) and runs them under @gjsify/unit. Built with `gjsify build tests/test.mts`
// for Node and GJS. Keep this list in sync when adding a test file.
import { run } from '@gjsify/unit';

import './helpers/isolate-env.ts';

import secretStore from './unit/secrets/store.test.ts';
import ericPlatform from './unit/elster/eric-platform.test.ts';
import ericWarnings from './unit/elster/eric-warnings.test.ts';
import ericRuntime from './unit/elster/eric-runtime.test.ts';
import ericBinding from './unit/elster/eric-binding.test.ts';
import ericAsciiPath from './unit/elster/eric-ascii-path.test.ts';
import ericStatusCache from './unit/elster/eric-status-cache.test.ts';
import ericSandbox from './unit/elster/eric-sandbox.test.ts';
import builtinDmsNoPaperless from './unit/elster/builtin-dms-no-paperless.test.ts';
import selfLaunch from './unit/actions/self-launch.test.ts';
import desktopMarkup from './unit/desktop/markup.test.ts';
import desktopErrorText from './unit/desktop/error-text.test.ts';
import desktopWhenSized from './unit/desktop/when-sized.test.ts';
import desktopLongList from './unit/desktop/long-list.test.ts';
import desktopAiJobDialog from './unit/frontends/desktop/ai-job-dialog.test.ts';
import desktopCommandWrites from './unit/frontends/desktop/command-writes.test.ts';
import desktopReadClient from './unit/desktop/read-client.test.ts';
import desktopScanDraft from './unit/desktop/scan-draft.test.ts';
import desktopChosenFile from './unit/desktop/chosen-file.test.ts';
import scanSteps from './unit/scan/scan.test.ts';
import scanQr from './unit/scan/qr.test.ts';
import scanCorners from './unit/scan/paint-corners.test.ts';
import desktopAppState from './unit/desktop/app-state.test.ts';
import desktopReadQueries from './unit/desktop/read-queries.test.ts';
import cliInterrupt from './unit/frontends/cli/interrupt.test.ts';
import withheldActions from './unit/frontends/withheld-actions.test.ts';
import toolGroups from './unit/frontends/tool-groups.test.ts';
import tierMap from './unit/assistant/tier-map.test.ts';
import assistantToolWords from './unit/assistant/tool-words.test.ts';
import startSize from './unit/assistant/start-size.test.ts';
import flatpakOpencode from './unit/assistant/flatpak-opencode.test.ts';
import paperlessCancel from './unit/core/actions/paperless/cancel.test.ts';
import launchModeSuite from './unit/desktop/launch-mode.test.ts';
import breakpointOrder from './unit/desktop/breakpoint-order.test.ts';
import phoneRules from './unit/desktop/phone-rules.test.ts';
import tabHubLogic from './unit/desktop/tab-hub-logic.test.ts';
import lastSection from './unit/desktop/last-section.test.ts';
import privacyAck from './unit/elster/privacy-ack.test.ts';
import kredit from './unit/finanzierung/kredit.test.ts';
import finanzierung from './unit/finanzierung/finanzierung.test.ts';

import paypalParser from './unit/clients/paypal-parser.test.ts';
import qontoExportParser from './unit/clients/qonto-export-parser.test.ts';
import opencodeProvider from './unit/clients/opencode-provider.test.ts';
import qontoRequest from './unit/clients/qonto-request.test.ts';
import requestTimeouts from './unit/clients/request-timeouts.test.ts';
import fintsInteraction from './unit/clients/fints-interaction.test.ts';
import clientInvoices from './unit/clients/qonto/client-invoices.test.ts';

import elsterConfig from './unit/config/elster-config.test.ts';
import configWriters from './unit/config/config-writers.test.ts';
import bmfImport from './unit/config/bmf-import.test.ts';
import syncConfig from './unit/config/sync-config.test.ts';
import workspace from './unit/config/workspace.test.ts';
import configManifest from './unit/config/config-manifest.test.ts';
import exampleManifest from './unit/config/example-manifest.test.ts';
import testIsolation from './unit/lib/test-isolation.test.ts';
import fieldCoverageScan from './unit/lib/field-coverage-scan.test.ts';
import renameFallback from './unit/config/rename-fallback.test.ts';
import entityCountry from './unit/config/entity-country.test.ts';
import taxOff from './unit/countries/tax-off.test.ts';
import taxGuards from './unit/countries/tax-guards.test.ts';
import userSettings from './unit/config/user-settings.test.ts';
import supportPrompt from './unit/config/support-prompt.test.ts';
import appIcons from './unit/config/app-icons.test.ts';
import backup from './unit/actions/backup.test.ts';
import backupEncrypted from './unit/actions/backup-encrypted.test.ts';
import entitySetup from './unit/actions/entity-setup.test.ts';
import lotsmanEmbed from './unit/assistant/lotsman-embed.test.ts';
import writeGuard from './unit/assistant/write-guard.test.ts';
import assistantApprovals from './unit/assistant/approvals.test.ts';
import bankRequest from './unit/assistant/bank-request.test.ts';
import restartCommand from './unit/assistant/restart-command.test.ts';
import commandJournal from './unit/commands/journal.test.ts';
import decidedByTest from './unit/commands/decided-by.test.ts';
import cliCatalogCommands from './unit/frontends/cli/catalog-commands.test.ts';
import cliCatalogGapActions4 from './unit/frontends/cli/catalog-gap-actions-4.test.ts';
import commandLayer from './unit/commands/layer.test.ts';
import mcpCommandLayer from './unit/commands/mcp.test.ts';
import commandTransaction from './unit/commands/transaction.test.ts';
import toolEffectsSuite from './unit/commands/effects.test.ts';
import rowHashSuite from './unit/commands/row-hash.test.ts';
import commandPreconditions from './unit/commands/preconditions.test.ts';
import mcpPreconditions from './unit/commands/mcp-preconditions.test.ts';
import commandCatalog from './unit/commands/catalog.test.ts';
import catalogToolsSuite from './unit/commands/catalog-tools.test.ts';
import actionGuardsSuite from './unit/commands/action-guards.test.ts';
import catalogReadsSuite from './unit/commands/catalog-reads.test.ts';
import catalogReads2Suite from './unit/commands/catalog-reads-2.test.ts';
import catalogXmlReadsSuite from './unit/commands/catalog-xml-reads.test.ts';
import elsterFormActionsSuite from './unit/commands/elster-form-actions.test.ts';
import catalogParityActions from './unit/commands/catalog-parity-actions.test.ts';
import catalogDmsDocumentActions from './unit/commands/catalog-dms-document-actions.test.ts';
import catalogInvoiceActions from './unit/commands/catalog-invoice-actions.test.ts';
import catalogElsterActions from './unit/commands/catalog-elster-actions.test.ts';
import catalogFilingActions from './unit/commands/catalog-filing-actions.test.ts';
import catalogGapActions3 from './unit/commands/catalog-gap-actions-3.test.ts';
import catalogGapActions3b from './unit/commands/catalog-gap-actions-3b.test.ts';
import catalogGapActions4 from './unit/commands/catalog-gap-actions-4.test.ts';
import catalogAgentOmitsSecrets from './unit/commands/catalog-agent-omits-secrets.test.ts';
import devicesManage from './unit/devices/manage.test.ts';
import devicesNode from './unit/devices/node.test.ts';
import devicesPairingDesk from './unit/devices/pairing-desk.test.ts';
import desktopDeviceText from './unit/desktop/device-text.test.ts';
import vaultSync from './unit/vault/sync.test.ts';
import vaultGuard from './unit/vault/guard.test.ts';
import vaultCommands from './unit/vault/commands.test.ts';
import vaultFolder from './unit/vault/folder.test.ts';
import vaultSealed from './unit/vault/sealed.test.ts';
import secretFieldsArchiveKey from './unit/commands/secret-fields-archive-key.test.ts';
import commandNesting from './unit/commands/nesting.test.ts';
import setupGaps from './unit/actions/setup-gaps.test.ts';
import mcpClients from './unit/actions/mcp-clients.test.ts';
import configLifecycle from './unit/config/lifecycle.test.ts';
import migrateForward from './unit/config/migrate-forward.test.ts';
import manifestRevisionSuite from './unit/config/manifest-revision.test.ts';
import ledgerOpen from './unit/lib/ledger-open.test.ts';
import ledgerTransaction from './unit/lib/ledger-transaction.test.ts';
import paths from './unit/config/paths.test.ts';
import demo from './unit/config/demo.test.ts';
import abilitiesSuite from './unit/config/abilities.test.ts';
import assistantOfferedSuite from './unit/config/assistant-offered.test.ts';
import importBatches from './unit/actions/import-batches.test.ts';
import classificationRules from './unit/actions/classification-rules.test.ts';
import recurringPeriod from './unit/actions/recurring-period.test.ts';
import recurringEmail from './unit/actions/recurring-email.test.ts';
import qontoFinalize from './unit/actions/qonto-finalize.test.ts';
import qontoInvoiceLifecycle from './unit/actions/qonto-invoice-lifecycle.test.ts';
import invoicesOverviewAction from './unit/actions/invoices-overview.test.ts';
import fileLock from './unit/lib/file-lock.test.ts';
import filingEvents from './unit/actions/filing-events.test.ts';
import prefilledData from './unit/actions/prefilled-data.test.ts';
import taxOfficeMessages from './unit/actions/tax-office-messages.test.ts';
import receiptDelete from './unit/actions/receipt-delete.test.ts';
import webGuard from './unit/web/guard.test.ts';
import webSessionToken from './unit/web/session-token.test.ts';
import webWindow from './unit/web/window.test.ts';
import webCatalogue from './unit/web/catalogue.test.ts';
import writesThroughCommands from './unit/frontends/writes-through-commands.test.ts';
import qontoMapping from './unit/invoices/qonto-mapping.test.ts';
import reconcileInvoices from './unit/invoices/reconcile.test.ts';
import recurringSchedules from './unit/actions/recurring-schedules.test.ts';
import sendInvoiceEmail from './unit/actions/send-invoice-email.test.ts';
import pushToQontoSuite from './unit/sync/push-to-qonto.test.ts';
import syncPlan from './unit/sync/sync-plan.test.ts';
import syncService from './unit/sync/sync-service.test.ts';
import syncAutoMatch from './unit/sync/sync-auto-match.test.ts';
import qontoGate from './unit/invoices/qonto-gate.test.ts';
import invoiceMail from './unit/mail/invoice-mail.test.ts';
import invoiceMailE2e from './unit/mail/invoice-mail-e2e.test.ts';
import sentCopy from './unit/mail/sent-copy.test.ts';
import desktopMailSender from './unit/mail/desktop-mail-sender.test.ts';
import notifyHints from './unit/notify/hints.test.ts';
import estKinder from './unit/actions/est-kinder.test.ts';
import validateSteuernummer from './unit/actions/validate-steuernummer.test.ts';
import storeReceipt from './unit/actions/store-receipt.test.ts';
import dokumentRegeln from './unit/dokumentregeln/regeln.test.ts';
import paperlessErklaerung from './unit/dokumentregeln/paperless-erklaerung.test.ts';
import dokumentRegelnFlow from './unit/dokumentregeln/dokumentregeln-flow.test.ts';
import mailEingangMime from './unit/mail-eingang/mime.test.ts';
import mailEingangAbruf from './unit/mail-eingang/abruf.test.ts';
import esclClient from './unit/clients/escl.test.ts';
import imapClient from './unit/clients/imap-client.test.ts';
import elsterSection from './unit/config/elster-section.test.ts';
import slug from './unit/config/slug.test.ts';
import editionBadges from './unit/lib/edition-badges.test.ts';

import presentersWorkspace from './unit/presenters/workspace.test.ts';
import presentersSession from './unit/presenters/session.test.ts';
import presentersFreiVerfuegbar from './unit/presenters/frei-verfuegbar-presenter.test.ts';
import presentersBuchungen from './unit/presenters/buchungen.test.ts';
import presentersBelege from './unit/presenters/belege.test.ts';
import presentersRechnungen from './unit/presenters/rechnungen.test.ts';
import presentersContracts from './unit/presenters/contracts.test.ts';
import presentersKonten from './unit/presenters/konten.test.ts';
import presentersZeiten from './unit/presenters/zeiten.test.ts';

import afa from './unit/lib/afa.test.ts';
import glossary from './unit/lib/glossary.test.ts';
import autoLink from './unit/lib/auto-link.test.ts';
import belegReview from './unit/actions/beleg-review.test.ts';
import estTarif from './unit/lib/est-tarif.test.ts';
import estBerechnung from './unit/lib/est-berechnung.test.ts';
import estAggregate from './unit/lib/est-aggregate.test.ts';
import estIntake from './unit/lib/est-intake.test.ts';
import estPlan from './unit/lib/est-plan.test.ts';
import estXml from './unit/lib/est-xml.test.ts';
import betriebsaufgabe from './unit/lib/betriebsaufgabe.test.ts';
import betriebsaufgabeGwg from './unit/elster/betriebsaufgabe-gwg.test.ts';
import aufgabebilanz from './unit/lib/aufgabebilanz.test.ts';
import aufgabeAnlagen from './unit/lib/aufgabe-anlagen.test.ts';
import bwa from './unit/lib/bwa.test.ts';
import chartsGeometry from './unit/lib/charts-geometry.test.ts';
import chartsPaint from './unit/lib/charts-paint.test.ts';
import wholeFile from './unit/lib/whole-file.test.ts';
import dateUtils from './unit/lib/date-utils.test.ts';
import formatLib from './unit/lib/format.test.ts';
import euerAggregate from './unit/lib/euer-aggregate.test.ts';
import euerTransactions from './unit/lib/euer-transactions.test.ts';
import euerAdjustments from './unit/lib/euer-adjustments.test.ts';
import explainFigure from './unit/lib/explain.test.ts';
import errorsTyped from './unit/lib/errors.test.ts';
import unencrypted from './unit/lib/unencrypted.test.ts';
import euerXml from './unit/lib/euer-xml.test.ts';
import feststellung from './unit/lib/feststellung.test.ts';
import feststellungXml from './unit/lib/feststellung-xml.test.ts';
import fristen from './unit/lib/fristen.test.ts';
import steuertermine from './unit/elster/steuertermine.test.ts';
import homeModel from './unit/elster/home.test.ts';
import doppelzahlung from './unit/invoices/doppelzahlung.test.ts';
import doppelzahlungText from './unit/invoices/doppelzahlung-text.test.ts';
import doppelzahlungSchema from './unit/config/doppelzahlung-schema.test.ts';
import steuerzahlungen from './unit/elster/steuerzahlungen.test.ts';
import freiVerfuegbar from './unit/elster/frei-verfuegbar.test.ts';
import steuerkontoScope from './unit/elster/steuerkonto-scope.test.ts';
import yearHinweise from './unit/elster/year-hinweise.test.ts';
import kontoauszug from './unit/elster/kontoauszug.test.ts';
import hinweiseHandlung from './unit/elster/hinweise-handlung.test.ts';
import geldPruefungen from './unit/elster/geld-pruefungen.test.ts';
import laufendeKosten from './unit/elster/laufende-kosten.test.ts';
import contracts from './unit/contracts/contracts.test.ts';
import zuPruefen from './unit/elster/zu-pruefen.test.ts';
import erstattung from './unit/elster/erstattung.test.ts';
import splitbuchung from './unit/elster/splitbuchung.test.ts';
import ustvaBuchungen from './unit/elster/ustva-buchungen.test.ts';
import vorsteuerOhneZahlung from './unit/elster/vorsteuer-ohne-zahlung.test.ts';
import projektErgebnis from './unit/elster/projekt-ergebnis.test.ts';
import vorAbgabe from './unit/elster/vor-abgabe.test.ts';
import crossChecks from './unit/elster/cross-checks.test.ts';
import filingSnapshots from './unit/elster/snapshots.test.ts';
import filingSignoffs from './unit/elster/signoffs.test.ts';
import ericSend from './unit/elster/eric-send.test.ts';
import submitFiling from './unit/elster/submit.test.ts';
import stammdaten from './unit/elster/stammdaten.test.ts';
import filingKeys from './unit/elster/filing-keys.test.ts';
import webFiling from './unit/elster/web-filing.test.ts';
import withPeriodTest from './unit/elster/with-period.test.ts';
import edsEnvelope from './unit/elster/eds-envelope.test.ts';
import storeRoot from './unit/lib/store-root.test.ts';
import kontoabfrage from './unit/elster/kontoabfrage.test.ts';
import prefilled from './unit/elster/prefilled.test.ts';
import taxOfficeMessage from './unit/elster/tax-office-message.test.ts';
import docApportion from './unit/elster/doc-apportion.test.ts';
import filings from './unit/lib/filings.test.ts';
import receiptText from './unit/lib/receipt-text.test.ts';
import pdfText from './unit/dms/pdf-text.test.ts';
import uebertragungsprotokoll from './unit/elster/uebertragungsprotokoll.test.ts';
import snapshotPeriod from './unit/lib/snapshot-period.test.ts';
import zve from './unit/lib/zve.test.ts';
import umsatzAufstellung from './unit/lib/umsatz-aufstellung.test.ts';
import steuerblattPdf from './unit/lib/steuerblatt-pdf.test.ts';
import reverseCharge from './unit/lib/reverse-charge.test.ts';
import ics from './unit/lib/ics.test.ts';
import gewst from './unit/lib/gewst.test.ts';
import gewstXml from './unit/lib/gewst-xml.test.ts';
import hinweise from './unit/lib/hinweise.test.ts';
import paypalEnrich from './unit/lib/paypal-enrich.test.ts';
import periods from './unit/lib/periods.test.ts';
import qontoExportEnrich from './unit/lib/qonto-export-enrich.test.ts';
import amazonEnrich from './unit/lib/amazon-enrich.test.ts';
import ledger from './unit/lib/ledger.test.ts';
import invoiceMailLog from './unit/lib/invoice-mail-log.test.ts';
import invoiceReminders from './unit/lib/invoice-reminders.test.ts';
import forderungen from './unit/invoices/forderungen.test.ts';
import invoicesOverview from './unit/invoices/overview.test.ts';
import sqliteBinding from './unit/lib/sqlite-binding.test.ts';
import contacts from './unit/lib/contacts.test.ts';
import classifications from './unit/lib/classifications.test.ts';
import ledgerBulkReads from './unit/lib/ledger-bulk-reads.test.ts';
import steuernummer from './unit/lib/steuernummer.test.ts';
import usteAggregate from './unit/lib/uste-aggregate.test.ts';
import usteXml from './unit/lib/uste-xml.test.ts';
import vordruckLines from './unit/lib/vordruck-lines.test.ts';
import wizard from './unit/lib/wizard.test.ts';
import llmJson from './unit/lib/llm-json.test.ts';
import moneyHelpers from './unit/lib/money-helpers.test.ts';
import qontoCategories from './unit/lib/qonto-categories.test.ts';
import pagination from './unit/lib/pagination.test.ts';
import params from './unit/lib/params.test.ts';
import parsing from './unit/lib/parsing.test.ts';
import promptDrift from './unit/lib/prompt-drift.test.ts';
import reconcile from './unit/lib/reconcile.test.ts';
import reconcileStore from './unit/lib/reconcile-store.test.ts';
import linkCandidates from './unit/lib/link-candidates.test.ts';
import selectTaxHelpers from './unit/lib/select-tax-helpers.test.ts';
import customFieldCoercion from './unit/lib/custom-field-coercion.test.ts';
import sepaQr from './unit/lib/sepa-qr.test.ts';
import transactions from './unit/lib/transactions.test.ts';
import ustvaXml from './unit/lib/ustva-xml.test.ts';
import txView from './unit/web/tx-view.test.ts';
import accountsWeb from './unit/web/accounts.test.ts';
import mcpBind from './unit/web/mcp-bind.test.ts';
import dms from './unit/dms/dms.test.ts';
import dmsInbox from './unit/dms/inbox.test.ts';
import dmsReconcileOpenItems from './unit/dms/reconcile-open-items.test.ts';
import dmsFintsStatements from './unit/dms/fints-statements.test.ts';
import reviewMetadataNote from './unit/paperless/review-metadata-note.test.ts';
import documentJobs from './unit/paperless/document-jobs.test.ts';
import paperlessUploadTools from './unit/paperless/upload-tools.test.ts';
import paperlessApiVersion from './unit/paperless/api-version.test.ts';
import recurringInvoices from './unit/invoices/recurring.test.ts';
import recurringReminder from './unit/invoices/recurring-reminder.test.ts';
import fristenReminder from './unit/actions/fristen-reminder.test.ts';
import headerTemplate from './unit/invoices/header-template.test.ts';
import projectAddressing from './unit/invoices/project-addressing.test.ts';
import projects from './unit/actions/projects.test.ts';
import projektZuordnung from './unit/actions/projekt-zuordnung.test.ts';
import rechnungProjekt from './unit/actions/rechnung-projekt.test.ts';
import projektPresenter from './unit/presenters/projekt.test.ts';
import outgoingInvoiceProvider from './unit/invoices/provider.test.ts';
import oneOffOutgoingInvoices from './unit/invoices/outgoing-invoices.test.ts';
import invoiceStoreTotals from './unit/invoices/store-totals.test.ts';
import invoiceStoreValidate from './unit/invoices/store-validate.test.ts';
import invoiceStoreRepo from './unit/invoices/store-repo.test.ts';
import invoiceIssuer from './unit/invoices/issuer.test.ts';
import eRechnungLesen from './unit/invoices/e-rechnung.test.ts';
import invoiceCiiXml from './unit/invoices/cii-xml.test.ts';
import invoicePdfModel from './unit/invoices/pdf-model.test.ts';
import selfInvoiceProvider from './unit/invoices/self-provider.test.ts';
import invoiceStatus from './unit/invoices/status.test.ts';
import invoiceForm from './unit/invoices/form.test.ts';
import invoiceActions from './unit/invoices/actions.test.ts';
import invoiceDraftAction from './unit/invoices/draft-action.test.ts';
import ohneKi from './unit/ai/ohne-ki.test.ts';
import engineConnection from './unit/ai/engine-connection.test.ts';

import timeStoreRepo from './unit/time/store-repo.test.ts';
import timeRules from './unit/time/time-rules.test.ts';
import timeImport from './unit/actions/time-import.test.ts';
import timeInvoice from './unit/actions/time-invoice.test.ts';
import contractsExtract from './unit/actions/contracts-extract.test.ts';
import buildProfileTest from './unit/core/build-profile.test.ts';

/**
 * The usual limits, 30 seconds for a group and 120 for all, are too close: "encrypted backup" derives keys
 * from passphrases and takes 11 to 13 seconds in CI, all together 75 to 97, and a busy computer needs more.
 * A group that runs out of time also goes on in the background and disturbs the ones after it. The
 * limit of a single test stays, so one that hangs still ends there.
 */
const LIMITS = { suiteTimeout: 90_000, timeout: 300_000 };

const suites = {
    timeStoreRepo,
    timeRules,
    timeImport,
    timeInvoice,
    contractsExtract,
    buildProfileTest,
    paypalParser,
    qontoExportParser,
    opencodeProvider,
    engineConnection,
    qontoRequest,
    requestTimeouts,
    fintsInteraction,
    clientInvoices,
    elsterConfig,
    configWriters,
    bmfImport,
    syncConfig,
    workspace,
    configManifest,
    exampleManifest,
    renameFallback,
    taxOff,
    taxGuards,
    entityCountry,
    userSettings,
    supportPrompt,
    appIcons,
    backup,
    backupEncrypted,
    entitySetup,
    lotsmanEmbed,
    restartCommand,
    writeGuard,
    assistantApprovals,
    bankRequest,
    commandJournal,
    commandLayer,
    decidedByTest,
    cliCatalogCommands,
    cliCatalogGapActions4,
    mcpCommandLayer,
    commandTransaction,
    toolEffectsSuite,
    rowHashSuite,
    commandPreconditions,
    mcpPreconditions,
    commandCatalog,
    catalogToolsSuite,
    actionGuardsSuite,
    catalogReadsSuite,
    catalogReads2Suite,
    catalogXmlReadsSuite,
    elsterFormActionsSuite,
    catalogParityActions,
    catalogDmsDocumentActions,
    catalogInvoiceActions,
    catalogElsterActions,
    catalogFilingActions,
    catalogGapActions3,
    catalogGapActions3b,
    catalogGapActions4,
    catalogAgentOmitsSecrets,
    devicesManage,
    devicesNode,
    devicesPairingDesk,
    desktopDeviceText,
    vaultSync,
    vaultGuard,
    vaultCommands,
    vaultFolder,
    vaultSealed,
    secretFieldsArchiveKey,
    commandNesting,
    setupGaps,
    mcpClients,
    configLifecycle,
    migrateForward,
    manifestRevisionSuite,
    ledgerOpen,
    ledgerTransaction,
    paths,
    demo,
    abilitiesSuite,
    assistantOfferedSuite,
    importBatches,
    classificationRules,
    recurringPeriod,
    recurringEmail,
    qontoFinalize,
    qontoInvoiceLifecycle,
    invoicesOverviewAction,
    qontoMapping,
    fileLock,
    receiptDelete,
    filingEvents,
    prefilledData,
    taxOfficeMessages,
    webGuard,
    webSessionToken,
    webWindow,
    webCatalogue,
    writesThroughCommands,
    reconcileInvoices,
    recurringSchedules,
    sendInvoiceEmail,
    pushToQontoSuite,
    syncPlan,
    syncService,
    syncAutoMatch,
    qontoGate,
    invoiceMail,
    invoiceMailE2e,
    sentCopy,
    desktopMailSender,
    editionBadges,
    notifyHints,
    estKinder,
    validateSteuernummer,
    storeReceipt,
    dokumentRegeln,
    paperlessErklaerung,
    dokumentRegelnFlow,
    mailEingangMime,
    mailEingangAbruf,
    esclClient,
    imapClient,
    elsterSection,
    slug,
    presentersWorkspace,
    presentersSession,
    presentersFreiVerfuegbar,
    presentersBuchungen,
    presentersBelege,
    presentersRechnungen,
    presentersContracts,
    presentersKonten,
    presentersZeiten,
    afa,
    glossary,
    autoLink,
    belegReview,
    estTarif,
    estBerechnung,
    estAggregate,
    estIntake,
    estPlan,
    estXml,
    betriebsaufgabe,
    betriebsaufgabeGwg,
    aufgabebilanz,
    aufgabeAnlagen,
    bwa,
    chartsGeometry,
    chartsPaint,
    wholeFile,
    dateUtils,
    formatLib,
    euerAggregate,
    euerTransactions,
    euerAdjustments,
    explainFigure,
    errorsTyped,
    euerXml,
    feststellung,
    feststellungXml,
    fristen,
    steuertermine,
    homeModel,
    doppelzahlung,
    doppelzahlungText,
    doppelzahlungSchema,
    forderungen,
    invoicesOverview,
    invoiceReminders,
    steuerzahlungen,
    freiVerfuegbar,
    steuerkontoScope,
    yearHinweise,
    kontoauszug,
    hinweiseHandlung,
    geldPruefungen,
    laufendeKosten,
    contracts,
    zuPruefen,
    erstattung,
    splitbuchung,
    ustvaBuchungen,
    vorsteuerOhneZahlung,
    projektErgebnis,
    vorAbgabe,
    crossChecks,
    filingSnapshots,
    filingSignoffs,
    ericSend,
    submitFiling,
    stammdaten,
    filingKeys,
    webFiling,
    withPeriodTest,
    edsEnvelope,
    storeRoot,
    kontoabfrage,
    prefilled,
    taxOfficeMessage,
    docApportion,
    filings,
    uebertragungsprotokoll,
    pdfText,
    receiptText,
    snapshotPeriod,
    zve,
    umsatzAufstellung,
    steuerblattPdf,
    reverseCharge,
    ics,
    gewst,
    gewstXml,
    hinweise,
    paypalEnrich,
    periods,
    qontoExportEnrich,
    amazonEnrich,
    ledger,
    invoiceMailLog,
    sqliteBinding,
    contacts,
    classifications,
    ledgerBulkReads,
    steuernummer,
    usteAggregate,
    usteXml,
    vordruckLines,
    wizard,
    llmJson,
    moneyHelpers,
    qontoCategories,
    pagination,
    params,
    parsing,
    promptDrift,
    reconcile,
    reconcileStore,
    linkCandidates,
    selectTaxHelpers,
    customFieldCoercion,
    sepaQr,
    transactions,
    ustvaXml,
    txView,
    accountsWeb,
    mcpBind,
    dms,
    dmsInbox,
    dmsReconcileOpenItems,
    dmsFintsStatements,
    reviewMetadataNote,
    documentJobs,
    paperlessUploadTools,
    paperlessApiVersion,
    recurringInvoices,
    recurringReminder,
    fristenReminder,
    headerTemplate,
    projectAddressing,
    projects,
    projektZuordnung,
    projektPresenter,
    rechnungProjekt,
    outgoingInvoiceProvider,
    oneOffOutgoingInvoices,
    invoiceStoreTotals,
    invoiceStoreValidate,
    invoiceStoreRepo,
    invoiceIssuer,
    invoiceCiiXml,
    eRechnungLesen,
    invoicePdfModel,
    selfInvoiceProvider,
    invoiceStatus,
    invoiceForm,
    invoiceActions,
    invoiceDraftAction,
    ohneKi,
    kredit,
    finanzierung,
    secretStore,
    ericPlatform,
    ericWarnings,
    ericRuntime,
    ericAsciiPath,
    ericBinding,
    ericStatusCache,
    ericSandbox,
    builtinDmsNoPaperless,
    selfLaunch,
    desktopMarkup,
    desktopErrorText,
    desktopWhenSized,
    desktopLongList,
    unencrypted,
    desktopAiJobDialog,
    desktopCommandWrites,
    desktopReadClient,
    desktopScanDraft,
    desktopChosenFile,
    scanSteps,
    scanQr,
    scanCorners,
    desktopAppState,
    desktopReadQueries,
    cliInterrupt,
    withheldActions,
    toolGroups,
    tierMap,
    assistantToolWords,
    startSize,
    flatpakOpencode,
    paperlessCancel,
    launchModeSuite,
    breakpointOrder,
    phoneRules,
    tabHubLogic,
    lastSection,
    privacyAck,
    testIsolation,
    fieldCoverageScan,
};

run(suites, LIMITS);

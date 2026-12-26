/**
 * <BhDokumenteView> — the Belege / Dokumente view (read-only list).
 *
 * Mirrors the document list of the web "Belege" (bh-documents-view): a searchable card grid in the
 * web, here a boxed list — title, correspondent · date, invoice number, linked-booking count, and
 * the amount. The data comes from the entity's DmsProvider (builtin = local, Paperless = outbound),
 * loaded async (see data/documents.ts). File preview / thumbnails / upload / link come later.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './dokumente-view.blp?template';
import { loadDocuments, type DmsDocument } from '../../../core/presenters/belege.ts';
import { appSession } from '../data/session.ts';
import { showToast } from '../toast.ts';
import { BhBelegMetadatenDialog } from './beleg-metadaten-dialog.ts';
import { BelegScanDialog } from './beleg-scan-dialog.ts';
import {
    acceptDroppedReceipts,
    pickAndStoreReceipts,
    presentUploadFailures,
    summarizeUpload,
    type UploadOutcome,
} from './beleg-upload.ts';
import { confirmDialog } from './dialogs.ts';
import { humanizeKey } from '../../../core/lib/qonto-categories.ts';
import type { AppEntity } from '../entities.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { prefillRecordOf } from '../../../core/invoices/e-rechnung/index.ts';
import { rechnungsartLabel } from './rechnungsart-row.ts';
import { GroupRows, LoadToken, amountLabel, emptyState, loadIntoStack, markup } from './util.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { hideOnPhone, pinnableCluster, rowActions } from '../widgets/responsive.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { BhAiJobDialog, type AiJobResult } from '../widgets/ai-job-dialog.ts';
import { aiJobSummaryLines } from '../widgets/ai-job-summary.ts';
import type { ClassifyDocumentsResult } from '../../../core/actions/paperless/classify-documents.ts';
import type { ReviewMetadataResult } from '../../../core/actions/paperless/review-metadata.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { loadPaperlessConfig } from '../../../core/config/index.ts';
import type { ViewAction } from '../view.ts';
import { headerActionsChanged } from '../widgets/header-actions.ts';

/** Cap the rendered rows — a non-virtualised boxed list stays snappy up to a few hundred. */
const MAX_ROWS = 400;

const DMS_LABEL: Record<string, string> = { builtin: _('built-in DMS'), paperless: 'Paperless' };

export class BhDokumenteView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _drop_hint: Gtk.Revealer;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhDokumenteView',
                Template,
                InternalChildren: ['stack', 'error_page', 'summary_group', 'list_group', 'drop_hint'],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly summary: GroupRows;
    private readonly list: GroupRows;
    private readonly aiJobDialog = new BhAiJobDialog();

    constructor() {
        super();
        this.summary = new GroupRows(this._summary_group);
        this.list = new GroupRows(this._list_group);
        acceptDroppedReceipts(
            this,
            (hovering) => this._drop_hint.set_reveal_child(hovering),
            (store) => {
                const { entity, year } = this;
                if (entity) void store(entity, year).then((outcome) => this.onStored(entity, year, outcome));
            },
        );
    }

    private entity: AppEntity | null = null;
    private year = 0;
    private paperlessReady = false;
    /** The list as last rendered — the dialog suggests values from the sender's earlier invoices. */
    private docs: DmsDocument[] = [];

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        try {
            loadPaperlessConfig();
            this.paperlessReady = true;
        } catch {
            this.paperlessReady = false;
        }
        headerActionsChanged(this);
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not load the receipts'),
            load: () => loadDocuments(appSession(), entity, year),
            fill: ({ docs, kind }) => this.fill(docs, kind, year),
        });
    }

    private fill(docs: DmsDocument[], kind: 'builtin' | 'paperless', year: number): void {
        const sorted = [...docs].sort((a, b) => ((a.created ?? '') < (b.created ?? '') ? 1 : -1));
        this.docs = sorted;
        this.fillSummary(sorted, kind, year);
        this.fillList(sorted);
        if (process.env.STEUER_APP_DEBUG) console.error(`[app] Belege ${year} ok: ${docs.length} (${kind})`);
    }

    private fillSummary(docs: DmsDocument[], kind: 'builtin' | 'paperless', year: number): void {
        this.summary.clear();
        this._summary_group.set_title(fmt(_('Receipts {year}'), { year }));
        const linked = docs.filter((d) => d.linkedTxIds.length > 0).length;
        const row = new Adw.ActionRow({
            title: fmt(_n('{n} receipt', '{n} receipts', docs.length), { n: docs.length }),
            subtitle: `${DMS_LABEL[kind] ?? humanizeKey(kind)} · ${fmt(_('{n} linked to a transaction'), { n: linked })}`,
        });

        // The way IN. There was no file upload anywhere in the desktop tree, so this list could
        // only ever review what the web UI or a file manager had put there — in an app whose
        // central promise is linking receipts to bookings. On a phone both are in the header bar.
        // The scanner is an icon: two labels do not fit beside the text in a window just above phone size.
        const scan = new Gtk.Button({ iconName: 'camera-photo-symbolic', valign: Gtk.Align.CENTER });
        scan.set_tooltip_text(_('Scan receipt'));
        scan.connect('clicked', () => this.onScan());
        const add = new Gtk.Button({ label: _('Add receipt'), valign: Gtk.Align.CENTER });
        add.add_css_class('suggested-action');
        add.connect('clicked', () => void this.onAddReceipts());
        for (const button of [scan, add]) row.add_suffix(hideOnPhone(button));
        if (this.paperlessReady) {
            const classify = new Gtk.Button({ label: _('Classify'), valign: Gtk.Align.CENTER });
            classify.set_tooltip_text(_('Classify documents by their content using AI'));
            classify.connect('clicked', () => this.classifyDocuments());
            const review = new Gtk.Button({ label: _('Review metadata'), valign: Gtk.Align.CENTER });
            review.set_tooltip_text(_('Review titles, correspondents and dates with AI'));
            review.connect('clicked', () => this.reviewMetadata());
            const cluster = rowActions([classify, review]);
            const pin = pinnableCluster(cluster);
            onNarrow(cluster, (narrow) => pin(narrow));
            row.add_suffix(cluster);
        }
        this.summary.add(row);
    }

    headerActions(): ViewAction[] {
        const add: ViewAction[] = [
            {
                label: _('Scan receipt'),
                iconName: 'camera-photo-symbolic',
                primary: true,
                run: () => this.onScan(),
            },
            { label: _('Add receipt'), iconName: 'list-add-symbolic', run: () => void this.onAddReceipts() },
        ];
        if (!this.paperlessReady) return add;
        return [
            ...add,
            {
                label: _('Classify documents'),
                iconName: 'folder-documents-symbolic',
                run: () => this.classifyDocuments(),
            },
            {
                label: _('Review metadata'),
                iconName: 'document-edit-symbolic',
                run: () => this.reviewMetadata(),
            },
        ];
    }

    private async classifyDocuments(): Promise<void> {
        const confirmed = await confirmDialog(this, {
            heading: _('Classify documents?'),
            body: _(
                'The content of the matching documents will be sent to the configured AI provider, and the document type of matching Paperless documents will be changed. Documents already processed keep their changes if you cancel.',
            ),
            confirmLabel: _p('button', 'Start'),
        });
        if (!confirmed) return;
        this.aiJobDialog.open(this, {
            title: _('Classify documents'),
            loadingDescription: _('Reading each document and choosing the best document type …'),
            safeHint: _('Document types are only changed when the AI is confident enough.'),
            run: async (signal) => ({
                summary: aiJobSummaryLines(
                    (await runAction(
                        'classify_documents',
                        {},
                        { origin: 'desktop', context: { signal } },
                    )) as ClassifyDocumentsResult,
                ),
            }),
        });
    }

    private async reviewMetadata(): Promise<void> {
        const confirmed = await confirmDialog(this, {
            heading: _('Review metadata?'),
            body: _(
                'The content of the matching documents will be sent to the configured AI provider, and titles, correspondents, dates and tags of matching Paperless documents will be changed. Documents already processed keep their changes if you cancel.',
            ),
            confirmLabel: _p('button', 'Start'),
        });
        if (!confirmed) return;
        this.aiJobDialog.open(this, {
            title: _('Review metadata'),
            loadingDescription: _('Reviewing titles, correspondents and dates for each document …'),
            safeHint: _('Documents already processed keep their changes when you cancel.'),
            run: async (signal) => ({
                summary: aiJobSummaryLines(
                    (await runAction(
                        'review_document_metadata',
                        {},
                        { origin: 'desktop', context: { signal } },
                    )) as ReviewMetadataResult,
                ),
            }),
        });
    }

    /** Open the metadata editor for one document; reload when it saved. */
    private onEditDocument(doc: DmsDocument): void {
        const entity = this.entity;
        if (!entity) return;
        const dialog = new BhBelegMetadatenDialog(
            doc,
            entity,
            this.docs.map(prefillRecordOf),
            (message, changed) => {
                showToast(message);
                if (!changed) return;
                // The amounts and the date are what the EÜR joins on, so the shared aggregate is stale.
                appSession().invalidate(entity.id, this.year);
                this.reload(entity, this.year);
            },
            this,
        );
        dialog.present(this);
    }

    /** Pick receipts, store them, report what failed by name, then reload the list. */
    private async onAddReceipts(): Promise<void> {
        const entity = this.entity;
        const root = this.get_root() as Gtk.Window | null;
        if (!entity || !root) return;

        const year = this.year;
        const outcome = await pickAndStoreReceipts(root, entity, year);
        if (outcome) this.onStored(entity, year, outcome);
    }

    private onScan(photos: string[] = []): void {
        const { entity, year } = this;
        const root = this.get_root() as Gtk.Window | null;
        if (!entity || !root) return;
        const dialog = new BelegScanDialog(root, entity, year, (outcome) => this.onStored(entity, year, outcome));
        dialog.open();
        void dialog.addPhotos(photos);
    }

    private onStored(entity: AppEntity, year: number, outcome: UploadOutcome): void {
        showToast(summarizeUpload(outcome));
        presentUploadFailures(this, outcome);
        if (outcome.stored > 0) {
            // New documents change the EÜR join, not just this list.
            appSession().invalidate(entity.id, year);
            if (this.entity) this.reload(this.entity, this.year);
        }
    }

    private fillList(docs: DmsDocument[]): void {
        this.list.clear();
        const shown = docs.slice(0, MAX_ROWS);
        this._list_group.set_description(
            docs.length > shown.length
                ? fmt(_('{shown} of {total} shown'), { shown: shown.length, total: docs.length })
                : fmt(_('{total} total'), { total: docs.length }),
        );
        if (shown.length === 0) {
            this.list.add(
                emptyState({
                    icon: 'document-open-symbolic',
                    title: _('No receipts this year'),
                    description: _(
                        'Invoices and receipts belong here — they are what input VAT and ' +
                            'business expenses are read from.',
                    ),
                    action: { label: _('Add receipts'), run: () => void this.onAddReceipts() },
                }),
            );
            return;
        }
        for (const d of shown) this.list.add(this.buildRow(d));

        // STEUER_APP_EDIT_DOC=1 (dev/testing hook): open the metadata editor on the first document,
        // so the form can be captured. An Adw.Dialog renders inside the window and shows up in the
        // devtools screenshot — unlike a popover.
        if (process.env.STEUER_APP_EDIT_DOC === '1' && shown[0]) this.onEditDocument(shown[0]);

        // STEUER_APP_SCAN=<photo>[,<photo>] (dev/testing hook): open the scanner with these photos, once.
        // `STEUER_APP_SCAN=` opens it with none.
        const photos = process.env.STEUER_APP_SCAN;
        if (photos !== undefined) {
            delete process.env.STEUER_APP_SCAN;
            this.onScan(photos.split(',').filter(Boolean));
        }

        // STEUER_APP_AI_JOB_DIALOG=1 (dev/testing hook): open the AI-job runner on a fake run that
        // never finishes, so the loading/cancel state can be captured.
        if (process.env.STEUER_APP_AI_JOB_DIALOG === '1') {
            this.aiJobDialog.open(this, {
                title: _('Classify documents'),
                loadingDescription: _('Reading each document and choosing the best document type …'),
                safeHint: _('Documents already processed keep their changes when you cancel.'),
                run: () => new Promise<AiJobResult>(() => {}),
            });
        }
    }

    private buildRow(d: DmsDocument): Adw.ActionRow {
        const linked =
            d.linkedTxIds.length > 0
                ? `⇄ ${fmt(_n('{n} transaction', '{n} transactions', d.linkedTxIds.length), { n: d.linkedTxIds.length })}`
                : _('no transaction');
        const sub = [
            d.correspondent,
            d.created ? deDate(d.created) : null,
            d.invoiceNumber ? fmt(_('No. {number}'), { number: d.invoiceNumber }) : null,
            rechnungsartLabel(d),
            d.ruleOrigin ? fmt(_('via rule {rule}'), { rule: d.ruleOrigin.label }) : null,
            linked,
        ].filter(Boolean);
        const row = new Adw.ActionRow({
            title: markup(d.title?.trim() || _('(untitled)')),
            subtitle: markup(sub.join(' · ')),
        });
        row.add_prefix(new Gtk.Image({ iconName: 'mail-attachment-symbolic' }));
        const amount = d.gross ?? d.net;
        if (amount != null) row.add_suffix(amountLabel(eur(amount)));

        // Editing by hand is the KI-free path: without a model, everything past the filename —
        // amounts, date, correspondent, invoice number — is simply absent, and the EÜR joins on
        // exactly those fields. Paperless has its own editor and no setMetadata here.
        if (d.dms === 'builtin') {
            row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic' }));
            row.set_activatable(true);
            row.connect('activated', () => this.onEditDocument(d));
        }
        return row;
    }
}

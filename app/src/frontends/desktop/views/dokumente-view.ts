/**
 * <BhDokumenteView> — the receipts of the year, from the built-in store or from Paperless.
 *
 * New ones come in from here by scanning, from a file or by dropping them. A receipt of the built-in
 * store can be edited by hand: without an AI everything past the file name — amounts, date, sender —
 * is missing, and those are what the EÜR joins on. Paperless has an editor of its own.
 */

import Adw from '@girs/adw-1';
import Gio from '@girs/gio-2.0';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './dokumente-view.blp?template';
import { can } from '../../../core/config/abilities.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { BhBelegMetadatenDialog } from './beleg-metadaten-dialog.ts';
import { BhBelegScanDialog } from './beleg-scan-dialog.ts';
import {
    acceptDroppedReceipts,
    pickAndStoreReceipts,
    presentUploadFailures,
    summarizeUpload,
    type UploadOutcome,
    waitingReceipts,
    waitingText,
} from './beleg-upload.ts';
import { type ChosenFile, chosenFile } from './chosen-file.ts';
import { confirmDialog } from './dialogs.ts';
import { humanizeKey } from '../../../core/lib/qonto-categories.ts';
import type { AppEntity } from '../entities.ts';
import { prefillRecordOf } from '../../../core/invoices/e-rechnung/prefill.ts';
import { BhDokumentRow } from './dokument-row.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { GroupRows, LoadToken, loadIntoStack, markup } from './util.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { hideOnPhone, pinnableCluster } from '../widgets/responsive.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { BhAiJobDialog, type AiJobResult } from '../widgets/ai-job-dialog.ts';
import { aiJobSummaryLines } from '../widgets/ai-job-summary.ts';
import type { ClassifyDocumentsResult } from '../../../core/actions/paperless/classify-documents.ts';
import type { ReviewMetadataResult } from '../../../core/actions/paperless/review-metadata.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { ViewAction } from '../view.ts';
import { headerActionsChanged } from '../widgets/header-actions.ts';

/** Cap the rendered rows — a non-virtualised boxed list stays snappy up to a few hundred. */
const MAX_ROWS = 400;

const DMS_LABEL: Record<string, string> = { builtin: _('built-in DMS'), paperless: 'Paperless' };

export class BhDokumenteView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _count: Adw.ActionRow;
    declare private _waiting: Adw.ActionRow;
    declare private _scan_button: Gtk.Button;
    declare private _add_button: Gtk.Button;
    declare private _ai_actions: Adw.WrapBox;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _nothing_yet: BhLeerHinweis;
    declare private _drop_hint: Gtk.Revealer;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhDokumenteView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'summary_group',
                    'count',
                    'waiting',
                    'scan_button',
                    'add_button',
                    'ai_actions',
                    'list_group',
                    'nothing_yet',
                    'drop_hint',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly list: GroupRows;
    private readonly aiJobDialog = new BhAiJobDialog();

    constructor() {
        super();
        this.list = new GroupRows(this._list_group);
        // Taken out, not hidden: the change to the width of a phone and back would show it.
        if (!can('scanning')) this._count.remove(this._scan_button);
        for (const button of [this._scan_button, this._add_button]) hideOnPhone(button);
        onNarrow(this._ai_actions, pinnableCluster(this._ai_actions));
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
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not load the receipts'),
            load: () =>
                Promise.all([
                    reads.documents(entity, year),
                    reads.paperlessReady().catch(() => false),
                    waitingReceipts(entity).catch(() => 0),
                ]),
            fill: ([{ docs, kind }, paperlessReady, waiting]) => {
                this._waiting.set_visible(waiting > 0);
                this._waiting.set_title(waitingText(waiting));
                this.paperlessReady = paperlessReady;
                this._ai_actions.set_visible(paperlessReady);
                headerActionsChanged(this);
                this.fill(docs, kind, year);
            },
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
        const linked = docs.filter((d) => d.linkedTxIds.length > 0).length;
        this._summary_group.set_title(fmt(_('Receipts {year}'), { year }));
        this._count.set_title(fmt(_n('{n} receipt', '{n} receipts', docs.length), { n: docs.length }));
        this._count.set_subtitle(
            markup(`${DMS_LABEL[kind] ?? humanizeKey(kind)} · ${fmt(_('{n} linked to a transaction'), { n: linked })}`),
        );
    }

    private _onScan(): void {
        this.onScan();
    }

    private _onAdd(): void {
        void this.onAddReceipts();
    }

    private _onClassify(): void {
        void this.classifyDocuments();
    }

    private _onReview(): void {
        void this.reviewMetadata();
    }

    headerActions(): ViewAction[] {
        const scan: ViewAction = {
            label: _('Scan receipt'),
            iconName: 'camera-photo-symbolic',
            primary: true,
            run: () => this.onScan(),
        };
        const add: ViewAction[] = [
            ...(can('scanning') ? [scan] : []),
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
        this.aiJobDialog.openOver(this, {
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
        this.aiJobDialog.openOver(this, {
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

    private onScan(photos: ChosenFile[] = []): void {
        const { entity, year } = this;
        const root = this.get_root() as Gtk.Window | null;
        if (!entity || !root) return;
        const dialog = new BhBelegScanDialog(root, entity, year, (outcome) => this.onStored(entity, year, outcome));
        dialog.openOver();
        void dialog.addPhotos(photos);
    }

    private onStored(entity: AppEntity, year: number, outcome: UploadOutcome): void {
        showToast(summarizeUpload(outcome));
        presentUploadFailures(this, outcome);
        if (outcome.stored + outcome.waiting > 0) {
            // New documents change the EÜR join, not just this list.
            appSession().invalidate(entity.id, year);
            if (this.entity) this.reload(this.entity, this.year);
        }
    }

    private fillList(docs: DmsDocument[]): void {
        const shown = docs.slice(0, MAX_ROWS);
        this._list_group.set_description(
            docs.length > shown.length
                ? fmt(_('{shown} of {total} shown'), { shown: shown.length, total: docs.length })
                : fmt(_('{total} total'), { total: docs.length }),
        );
        this._nothing_yet.set_visible(shown.length === 0);
        this.list.fillFrom(
            shown,
            (d) => new BhDokumentRow(d, d.dms === 'builtin' ? () => this.onEditDocument(d) : null),
        );
        if (shown.length === 0) return;

        // STEUER_APP_EDIT_DOC=1 (dev/testing hook): open the metadata editor on the first document,
        // so the form can be captured. An Adw.Dialog renders inside the window and shows up in the
        // devtools screenshot — unlike a popover.
        if (process.env.STEUER_APP_EDIT_DOC === '1' && shown[0]) this.onEditDocument(shown[0]);

        // STEUER_APP_SCAN=<photo>[,<photo>] (dev/testing hook): open the scanner with these photos, once.
        // `STEUER_APP_SCAN=` opens it with none.
        const photos = process.env.STEUER_APP_SCAN;
        if (photos !== undefined) {
            delete process.env.STEUER_APP_SCAN;
            const files = photos.split(',').filter(Boolean);
            this.onScan(files.map((path) => chosenFile(Gio.File.new_for_path(path))));
        }

        // STEUER_APP_AI_JOB_DIALOG=1 (dev/testing hook): open the AI-job runner on a fake run that
        // never finishes, so the loading/cancel state can be captured.
        if (process.env.STEUER_APP_AI_JOB_DIALOG === '1') {
            this.aiJobDialog.openOver(this, {
                title: _('Classify documents'),
                loadingDescription: _('Reading each document and choosing the best document type …'),
                safeHint: _('Documents already processed keep their changes when you cancel.'),
                run: () => new Promise<AiJobResult>(() => {}),
            });
        }
    }
}

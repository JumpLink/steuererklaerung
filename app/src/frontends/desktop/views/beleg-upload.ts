/**
 * Adding a receipt from the native app.
 *
 * There was no file upload anywhere in the desktop tree — the only `Gtk.FileDialog`s were the ERiC
 * keystore picker and Speichern-unter. A receipt got into the built-in DMS by dropping it into the
 * web UI or by hand; the Beleg-Eingang list could only ever review what something else had put
 * there. For an app whose central promise is "Belege mit Buchungen verknüpfen", that is a hole in
 * the middle of it.
 *
 * The rules — which types, how large, what date — are NOT here. They live in the shared
 * `core/lib/receipts.ts` and `core/actions/documents.ts` alongside the web route's, so the two surfaces cannot drift into
 * accepting different files.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import Gio from '@girs/gio-2.0';
import Gtk from '@girs/gtk-4.0';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { RECEIPT_FORMATS_LABEL, RECEIPT_PATTERNS } from '../../../core/lib/receipts.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import type { AppEntity } from '../entities.ts';
import { reads } from '../read/index.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

export interface UploadOutcome {
    stored: number;
    failed: Array<{ filename: string; reason: string }>;
    /** The names of the entities that have one of the stored files too; empty when there is none. */
    alsoIn: string;
    /** Paperless took the files: they wait in its inbox and are not in the list yet. */
    inInbox: boolean;
}

/** A file on its way into the DMS. */
export interface ReceiptFile {
    filename: string;
    read(): Uint8Array;
    /** Its text, when it was read already. */
    text?: string;
}

const fromDisk = (path: string): ReceiptFile => ({ filename: basename(path), read: () => readFileSync(path) });

/**
 * Pick one or more receipts and store them.
 *
 * MULTI-select on purpose: receipts arrive as a stack, and a picker that takes one file at a time
 * turns "add this month's invoices" into twelve trips through the same dialog.
 *
 * Each file is stored independently and a failure does not abort the rest — with ten files picked,
 * one unsupported type must not cost the other nine. The outcome names every file that failed and
 * why, because "3 von 10 gespeichert" without the list leaves the user guessing which three.
 */
export async function pickAndStoreReceipts(
    parent: Gtk.Window,
    entity: AppEntity,
    year: number,
    opts: { linkTxId?: string } = {},
): Promise<UploadOutcome | null> {
    const paths = await pickReceiptFiles(parent);
    return paths.length === 0 ? null : storeReceipts(paths.map(fromDisk), entity, year, opts); // none = cancelled
}

export async function storeReceipts(
    files: readonly ReceiptFile[],
    entity: AppEntity,
    year: number,
    opts: { linkTxId?: string } = {},
): Promise<UploadOutcome> {
    const outcome: UploadOutcome = { stored: 0, failed: [], alsoIn: '', inInbox: false };
    const others = new Set<string>();
    for (const { filename, read, text } of files) {
        try {
            const doc = (await runAction(
                'store_receipt',
                {
                    entityId: entity.id,
                    bytes: read(),
                    filename,
                    viewYear: year,
                    linkTxId: opts.linkTxId,
                    text,
                },
                { origin: 'desktop' },
            )) as DmsDocument;
            outcome.stored++;
            outcome.inInbox ||= doc.dms === 'paperless';
            for (const id of doc.alsoIn ?? []) others.add(id);
        } catch (err) {
            outcome.failed.push({ filename, reason: errorText(err) });
        }
    }
    // The receipts are stored: names that cannot be read must not turn that into a failure.
    if (others.size > 0) outcome.alsoIn = await reads.entityNames([...others]).catch(() => [...others].join(', '));
    return outcome;
}

/**
 * Let `widget` take receipts dropped onto it, by the same way as the picker: a file of another type is
 * named in the outcome like any other failure. `onHover` turns the hint on and off while files hover.
 */
export function acceptDroppedReceipts(
    widget: Gtk.Widget,
    onHover: (hovering: boolean) => void,
    onDrop: (store: (entity: AppEntity, year: number) => Promise<UploadOutcome>) => void,
): Gtk.DropTarget {
    const target = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
    target.connect('enter', () => {
        onHover(true);
        return Gdk.DragAction.COPY;
    });
    target.connect('leave', () => onHover(false));
    target.connect('drop', (_target, value) => {
        onHover(false);
        const files = droppedFiles((value as unknown as Gdk.FileList).get_files());
        if (files.paths.length + files.failed.length === 0) return false;
        onDrop(async (entity, year) => {
            const outcome = await storeReceipts(files.paths.map(fromDisk), entity, year);
            return { ...outcome, failed: [...files.failed, ...outcome.failed] };
        });
        return true;
    });
    widget.add_controller(target);
    return target;
}

/** The local paths behind dropped files. One that is only reachable over the network has none. */
function droppedFiles(files: readonly Gio.File[]): { paths: string[]; failed: UploadOutcome['failed'] } {
    const paths: string[] = [];
    const failed: UploadOutcome['failed'] = [];
    for (const file of files) {
        const path = file.get_path();
        if (path) paths.push(path);
        else failed.push({ filename: file.get_basename() ?? file.get_uri(), reason: _('This is not a local file.') });
    }
    return { paths, failed };
}

async function pickReceiptFiles(parent: Gtk.Window): Promise<string[]> {
    const filter = new Gtk.FileFilter({ name: fmt(_('Receipts ({formats})'), { formats: RECEIPT_FORMATS_LABEL }) });
    for (const pattern of RECEIPT_PATTERNS) filter.add_pattern(pattern);
    return pickFiles(parent, _('Add receipt(s)'), filter);
}

/**
 * Pick any number of files.
 *
 * `Gtk.FileDialog` directly rather than `@gjsify/adwaita-app`'s `pickFile`, which only takes ONE
 * file — and receipts arrive as a stack, so a one-at-a-time picker turns "add this month's
 * invoices" into twelve trips through the same dialog. The toolkit deliberately does not hide
 * Adw/GTK, so reaching for the widget underneath is the intended move, not a workaround.
 *
 * Cancelling rejects rather than returning null, hence the catch: a cancelled dialog is a normal
 * outcome, not an error to report.
 */
export async function pickFiles(parent: Gtk.Window, title: string, filter: Gtk.FileFilter): Promise<string[]> {
    const filters = new Gio.ListStore({ itemType: Gtk.FileFilter.$gtype });
    filters.append(filter);
    const dialog = new Gtk.FileDialog({ title, filters, defaultFilter: filter });

    return new Promise<string[]>((resolve) => {
        dialog.open_multiple(parent, null, (source, result) => {
            try {
                const model = (source as Gtk.FileDialog).open_multiple_finish(result);
                const out: string[] = [];
                for (let i = 0; i < (model?.get_n_items() ?? 0); i++) {
                    const path = (model?.get_item(i) as Gio.File | null)?.get_path();
                    if (path) out.push(path);
                }
                resolve(out);
            } catch {
                resolve([]); // cancelled or dismissed
            }
        });
    });
}

/** One line summarising an upload, for a toast. */
export function summarizeUpload(outcome: UploadOutcome): string {
    if (outcome.inInbox) {
        return fmt(_('{message}. New receipts wait in the Paperless inbox.'), {
            message: summarizeUpload({ ...outcome, inInbox: false }),
        });
    }
    if (outcome.alsoIn) {
        // Worth a word: the same receipt must not be deducted twice.
        return fmt(_('{message}. Also in: {entities}'), {
            message: summarizeUpload({ ...outcome, alsoIn: '' }),
            entities: outcome.alsoIn,
        });
    }
    if (outcome.failed.length === 0) {
        return fmt(_n('{n} receipt added', '{n} receipts added', outcome.stored), { n: outcome.stored });
    }
    if (outcome.stored === 0) return fmt(_('No receipt added ({failed} failed)'), { failed: outcome.failed.length });
    return fmt(_('{stored} added, {failed} failed'), { stored: outcome.stored, failed: outcome.failed.length });
}

/**
 * Show what failed, when anything did.
 *
 * A dialog rather than a toast: the toast says how many, and a user who just handed over ten files
 * needs to know WHICH ones did not make it — a message that disappears after four seconds cannot
 * carry that.
 */
export function presentUploadFailures(parent: Gtk.Widget, outcome: UploadOutcome): void {
    if (outcome.failed.length === 0) return;
    const lines = outcome.failed.map((f) => `• ${f.filename}: ${f.reason}`).join('\n');
    const dialog = new Adw.AlertDialog({
        heading: outcome.stored > 0 ? _('Not all receipts could be saved') : _('Receipt could not be saved'),
        body: lines,
    });
    dialog.add_response('close', _('Close'));
    dialog.present(parent);
}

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
import Gtk from '@girs/gtk-4.0';

import { RECEIPT_FORMATS_LABEL, RECEIPT_SUFFIXES } from '../../../core/lib/receipts.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { WAITING } from '../../../core/commands/catalog/waiting.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import type { AppEntity } from '../entities.ts';
import { reads } from '../read/index.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { type ChosenFile, chosenFile } from './chosen-file.ts';
import { pickFiles } from './datei-waehlen.ts';

export interface UploadOutcome {
    stored: number;
    /** Kept on this device until the main device is reachable. */
    waiting: number;
    failed: Array<{ filename: string; reason: string }>;
    /** The names of the entities that have one of the stored files too; empty when there is none. */
    alsoIn: string;
    /** Paperless took the files: they wait in its inbox and are not in the list yet. */
    inInbox: boolean;
}

/** A file on its way into the DMS. */
export interface ReceiptFile extends ChosenFile {
    /** Its text, when it was read already. */
    text?: string;
}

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
    const files = await pickFiles(parent, _('Add receipt(s)'), {
        name: fmt(_('Receipts ({formats})'), { formats: RECEIPT_FORMATS_LABEL }),
        suffixes: RECEIPT_SUFFIXES,
    });
    return files.length === 0 ? null : storeReceipts(files, entity, year, opts); // none = cancelled
}

export async function storeReceipts(
    files: readonly ReceiptFile[],
    entity: AppEntity,
    year: number,
    opts: { linkTxId?: string } = {},
): Promise<UploadOutcome> {
    const outcome: UploadOutcome = { stored: 0, waiting: 0, failed: [], alsoIn: '', inInbox: false };
    const others = new Set<string>();
    for (const { filename, read, text } of files) {
        try {
            const answer = await runAction(
                'store_receipt',
                {
                    entityId: entity.id,
                    bytes: await read(),
                    filename,
                    viewYear: year,
                    linkTxId: opts.linkTxId,
                    text,
                },
                { origin: 'desktop', mayWait: true },
            );
            if (answer === WAITING) {
                outcome.waiting++;
                continue;
            }
            const doc = answer as DmsDocument;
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
        const files = (value as unknown as Gdk.FileList).get_files().map(chosenFile);
        if (files.length === 0) return false;
        onDrop((entity, year) => storeReceipts(files, entity, year));
        return true;
    });
    widget.add_controller(target);
    return target;
}

/** How many receipts of this entity are still on their way to the main device. */
export async function waitingReceipts(entity: AppEntity): Promise<number> {
    const { changes } = await reads.devices();
    return changes.filter(
        ({ action, input, state }) =>
            action === 'store_receipt' &&
            (input as { entityId?: unknown }).entityId === entity.id &&
            (state === 'queued' || state === 'sent'),
    ).length;
}

export const waitingText = (n: number): string =>
    fmt(_n('{n} receipt waits for the main device', '{n} receipts wait for the main device', n), { n });

/** One line summarising an upload, for a toast. */
export function summarizeUpload(outcome: UploadOutcome): string {
    if (outcome.waiting > 0) {
        const waiting = waitingText(outcome.waiting);
        if (outcome.stored + outcome.failed.length === 0) return waiting;
        return `${summarizeUpload({ ...outcome, waiting: 0 })}. ${waiting}`;
    }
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
        heading:
            outcome.stored + outcome.waiting > 0
                ? _('Not all receipts could be saved')
                : _('Receipt could not be saved'),
        body: lines,
    });
    dialog.add_response('close', _('Close'));
    dialog.present(parent);
}

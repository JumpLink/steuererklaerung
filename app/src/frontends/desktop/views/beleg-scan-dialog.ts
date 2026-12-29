/**
 * <BhBelegScanDialog> — scan a receipt: pages from the camera, a scanner or photos in, one PDF with text out.
 *
 * Every photo is cropped, straightened and cleaned on its own first, so most of the time there is
 * nothing left to do but save. What came out wrong can be corrected: the corners, the rotation and the
 * look. The work itself is in the scan worker (../scan); this file only shows it.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import { isWhole, LOOKS, turnedBy, WHOLE } from '@steuererklaerung/scan';

import { localDay, localTimeForFile } from '../../../core/lib/dates.ts';
import { scanPages } from '../data/scanner.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { cameraApp, hasCamera } from '../scan/camera.ts';
import { scanChannel } from '../scan/channel.ts';
import { ScanDraft, type DraftPage } from '../scan/draft.ts';
import type { Picture, ScanApi } from '../scan/protocol.ts';
import type { BhCornerEditor } from '../widgets/corner-editor.ts';
// The template makes these.
import '../widgets/corner-editor.ts';
import '../widgets/menu-eintrag.ts';
import { WorkerClient } from '../worker/client.ts';
import Template from './beleg-scan-dialog.blp?template';
import { storeReceipts, type UploadOutcome } from './beleg-upload.ts';
import type { ChosenFile } from './chosen-file.ts';
import { pickFiles } from './datei-waehlen.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import type { BhScanCameraPage } from './scan-camera-page.ts';
import './scan-camera-page.ts';
import type { BhScanScannerPage } from './scan-scanner-page.ts';
import './scan-scanner-page.ts';
import { BhScanSeiteKnopf } from './scan-seite-knopf.ts';
import { clearChildren } from './util.ts';

/** What fills the dialog. */
type View = 'start' | 'camera' | 'scanner' | 'busy' | 'edit';

const texture = ({ jpeg }: Picture): Gdk.Texture => Gdk.Texture.new_from_bytes(new GLib.Bytes(jpeg));

export class BhBelegScanDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegScanDialog',
                Template,
                InternalChildren: [
                    'save_button',
                    'stack',
                    'camera_button',
                    'scanner_button',
                    'camera_page',
                    'scanner_page',
                    'busy_label',
                    'not_found',
                    'pictures',
                    'result',
                    'editor',
                    'tools',
                    'crop',
                    'automatic',
                    'corners_toggle',
                    'look',
                    'strip',
                    'camera_entry',
                ],
            },
            this,
        );
    }

    declare private _save_button: Gtk.Button;
    declare private _stack: Gtk.Stack;
    declare private _camera_button: Gtk.Button;
    declare private _scanner_button: Gtk.Button;
    declare private _camera_page: BhScanCameraPage;
    declare private _scanner_page: BhScanScannerPage;
    declare private _busy_label: Gtk.Label;
    declare private _not_found: Adw.Banner;
    declare private _pictures: Gtk.Stack;
    declare private _result: Gtk.Picture;
    declare private _editor: BhCornerEditor;
    declare private _tools: Gtk.Box;
    declare private _crop: Gtk.Revealer;
    declare private _automatic: Gtk.Button;
    declare private _corners_toggle: Gtk.ToggleButton;
    declare private _look: Gtk.DropDown;
    declare private _strip: Gtk.Box;
    declare private _camera_entry: Gtk.Button;

    private readonly worker = new WorkerClient<ScanApi>(scanChannel);
    private readonly draft = new ScanDraft(this.worker);
    /** Aborted when the dialog closes, which also stops a scanner that is still at work. */
    private readonly closing = new AbortController();
    private current: DraftPage | null = null;
    /** Counts the previews asked for, so that a late one does not replace a newer one. */
    private asked = 0;
    /** True while the controls are set from the page, which must not count as a change of it. */
    private filling = false;

    constructor(
        private readonly window: Gtk.Window,
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly onStored: (outcome: UploadOutcome) => void,
    ) {
        super();
        if (!hasCamera()) {
            this._camera_button.set_visible(false);
            this._camera_entry.set_visible(false);
            this._scanner_button.add_css_class('suggested-action');
        }
        const onBack = (): void => this.showPage(this.current);
        this._camera_page.events = {
            onPhoto: (photo) => void this.addPhotos([photo]),
            onBack,
            onError: (message) => void this.fail(_('The camera does not work'), message),
        };
        this._scanner_page.events = { onScanner: (url) => void this.scan(url), onBack };
        this._editor.onChanged = (corners) => {
            if (!this.current) return;
            this.current.edit.corners = corners;
            this._not_found.set_revealed(false);
        };
    }

    openOver(): void {
        this.present(this.window);
    }

    // ── Pages ───────────────────────────────────────────────────────────────────────────────────

    private async _onPhotos(): Promise<void> {
        const kind = { name: _('Photos'), mimeType: 'image/*' };
        await this.addPhotos(await pickFiles(this.window, _('Choose photos'), kind));
    }

    private async _onCamera(): Promise<void> {
        if (!cameraApp) {
            this.showView('camera');
            return this._camera_page.start();
        }
        try {
            const photo = await cameraApp.takePhoto();
            if (photo) await this.addPhotos([photo]);
        } catch (err) {
            await this.fail(_('The camera does not work'), errorText(err));
        }
    }

    private _onScanner(): void {
        this.showView('scanner');
        void this._scanner_page.search();
    }

    private async scan(url: string): Promise<void> {
        this.showBusy(_('Scanning …'));
        try {
            const pages = await scanPages(
                url,
                (number) => this.showBusy(fmt(_('Scanning … {number} done'), { number })),
                this.closing.signal,
            );
            if (!this.closing.signal.aborted) await this.addPhotos(pages, { whole: true });
        } catch (err) {
            if (!this.closing.signal.aborted) await this.fail(_('The scan did not work'), errorText(err));
        }
    }

    private async fail(heading: string, message: string): Promise<void> {
        this.showPage(this.current);
        await errorDialog(this, heading, message);
    }

    /** Add photos as pages. One that cannot be read does not stop the others. */
    async addPhotos(photos: readonly (ChosenFile | Uint8Array)[], { whole = false } = {}): Promise<void> {
        if (photos.length === 0) return;
        const failed: string[] = [];
        let added: DraftPage | null = null;
        for (const photo of photos) {
            this.showBusy(_('Looking for the paper …'));
            try {
                const bytes = photo instanceof Uint8Array ? photo : await photo.read();
                const page = await this.draft.add(bytes, { whole });
                added ??= page;
            } catch (err) {
                failed.push(errorText(err));
            }
        }
        this.showPage(added ?? this.current);
        if (failed.length > 0) {
            await errorDialog(this, _('Not every photo could be added'), [...new Set(failed)].join('\n'));
        }
    }

    private async _onRemovePage(): Promise<void> {
        const page = this.current;
        if (!page) return;
        const at = this.draft.pages.indexOf(page);
        await this.draft.remove(page);
        this.showPage(this.draft.pages[at] ?? this.draft.pages.at(-1) ?? null);
    }

    private turn(quarters: number): void {
        if (!this.current) return;
        this.current.edit.turn = turnedBy(this.current.edit.turn, quarters);
        this._corners_toggle.set_active(false);
        void this.refresh();
    }

    private setCorners(corners: DraftPage['edit']['corners']): void {
        if (!this.current) return;
        this.current.edit.corners = corners;
        this._not_found.set_revealed(false);
        this._editor.setCorners(corners);
    }

    // ── What is shown ───────────────────────────────────────────────────────────────────────────

    private showView(view: View): void {
        if (view !== 'camera') this._camera_page.stop();
        this._stack.set_visible_child_name(view);
        this._tools.set_visible(view === 'edit');
        this._save_button.set_visible(view === 'edit');
        this.set_can_close(view !== 'busy' && this.draft.pages.length === 0);
    }

    private showBusy(text: string): void {
        this._busy_label.set_label(text);
        this.showView('busy');
    }

    private showPage(page: DraftPage | null): void {
        this.current = page;
        this.showView(page ? 'edit' : 'start');
        if (!page) return;
        this.filling = true;
        this._look.set_selected(LOOKS.indexOf(page.edit.look));
        this.filling = false;
        this._editor.showPhoto(texture(page.photo), page.edit.corners);
        this._automatic.set_sensitive(page.found !== null);
        const undecided = page.unsure && isWhole(page.edit.corners);
        this._not_found.set_revealed(undecided);
        this.fillStrip();
        this._result.set_paintable(null);
        this._corners_toggle.set_active(undecided);
        this._onCornersToggled();
    }

    /** The page as it will be saved, or the photo with the corners. */
    private _onCornersToggled(): void {
        const corners = this._corners_toggle.get_active();
        this._pictures.set_visible_child_name(corners ? 'corners' : 'result');
        this._crop.set_reveal_child(corners);
        if (!corners) void this.refresh();
    }

    private async refresh(): Promise<void> {
        const page = this.current;
        if (!page) return;
        const asked = ++this.asked;
        try {
            const picture = await this.draft.preview(page);
            if (asked === this.asked) this._result.set_paintable(texture(picture));
        } catch (err) {
            if (asked === this.asked) await errorDialog(this, _('Could not show the page'), errorText(err));
        }
    }

    private fillStrip(): void {
        clearChildren(this._strip);
        this.draft.pages.forEach((page, i) => {
            const button = new BhScanSeiteKnopf(i + 1, texture(page.photo), page === this.current);
            button.connect('clicked', () => this.showPage(page));
            this._strip.append(button);
        });
    }

    private _onLook(): void {
        if (this.filling || !this.current) return;
        this.current.edit.look = LOOKS[this._look.get_selected()];
        void this.refresh();
    }

    private _onRotateLeft(): void {
        this.turn(-1);
    }

    private _onRotateRight(): void {
        this.turn(1);
    }

    private _onAutomatic(): void {
        this.setCorners(this.current?.found ?? WHOLE);
    }

    private _onWhole(): void {
        this.setCorners(WHOLE);
    }

    // ── The end ─────────────────────────────────────────────────────────────────────────────────

    private async _onSave(): Promise<void> {
        const count = this.draft.pages.length;
        try {
            const { pdf, text } = await this.draft.finish((number) =>
                this.showBusy(fmt(_('Reading the text of page {number} of {count} …'), { number, count })),
            );
            this.showBusy(_('Saving …'));
            const now = new Date();
            const filename = fmt(_('Scan {date}'), { date: `${localDay(now)} ${localTimeForFile(now)}` });
            const file = { filename: `${filename}.pdf`, read: async () => pdf, text };
            const outcome = await storeReceipts([file], this.entity, this.year);
            if (outcome.failed.length > 0) throw new Error(outcome.failed[0].reason);
            this.force_close();
            this.onStored(outcome);
        } catch (err) {
            await this.fail(_('The receipt could not be saved'), errorText(err));
        }
    }

    private async _onCloseAttempt(): Promise<void> {
        const discard = await confirmDialog(this, {
            heading: _('Discard this scan?'),
            body: _('The pages have not been saved yet.'),
            confirmLabel: _('Discard'),
            destructive: true,
        });
        if (discard) this.force_close();
    }

    private _onClosed(): void {
        this.closing.abort();
        this._camera_page.stop();
        this.worker.close();
    }
}

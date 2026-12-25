/**
 * Scan a receipt: pages from the camera, a scanner or photos in, one PDF with text out.
 *
 * Every photo is cropped, straightened and cleaned on its own first, so most of the time there is
 * nothing left to do but save. What came out wrong can be corrected: the corners, the rotation and the
 * look. The work itself is in the scan worker (../scan); this file only shows it.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';
import { isWhole, LOOKS, turnedBy, WHOLE, type Look } from '@steuererklaerung/scan';

import { scanPages } from '../../../core/clients/escl/index.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { hasCamera } from '../scan/camera.ts';
import { scanChannel } from '../scan/channel.ts';
import { ScanDraft, type DraftPage } from '../scan/draft.ts';
import type { Picture, ScanApi } from '../scan/protocol.ts';
import { CornerEditor } from '../widgets/corner-editor.ts';
import { menuItem } from '../widgets/responsive.ts';
import { WorkerClient } from '../worker/client.ts';
import { pickFiles, storeReceipts, type UploadOutcome } from './beleg-upload.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { ScanCameraPage } from './scan-camera-page.ts';
import { ScanScannerPage } from './scan-scanner-page.ts';

const LOOK_LABELS: Record<Look, string> = {
    colour: _('Colour'),
    grey: _('Greyscale'),
    'black-white': _('Black and white'),
    photo: _('As photographed'),
};

/** What fills the dialog. */
type View = 'start' | 'camera' | 'scanner' | 'busy' | 'edit';

/** A way to get pages. */
interface Source {
    label: string;
    iconName: string;
    run: () => void;
}

const THUMB = { width: 40, height: 52 };

const texture = ({ jpeg }: Picture): Gdk.Texture => Gdk.Texture.new_from_bytes(new GLib.Bytes(jpeg));

function iconButton(iconName: string, tooltipText: string, run: () => void): Gtk.Button {
    const button = new Gtk.Button({ iconName, tooltipText });
    button.connect('clicked', run);
    return button;
}

function textButton(label: string, run: () => void): Gtk.Button {
    const button = new Gtk.Button({ label });
    button.connect('clicked', run);
    return button;
}

function centredRow(children: Gtk.Widget[]): Gtk.Box {
    const row = new Gtk.Box({ spacing: 6, halign: Gtk.Align.CENTER });
    for (const child of children) row.append(child);
    return row;
}

export class BelegScanDialog {
    private readonly dialog = new Adw.Dialog({ title: _('Scan receipt'), contentWidth: 640, contentHeight: 760 });
    private readonly worker = new WorkerClient<ScanApi>(scanChannel);
    private readonly draft = new ScanDraft(this.worker);
    /** Aborted when the dialog closes, which also stops a scanner that is still at work. */
    private readonly closing = new AbortController();
    private current: DraftPage | null = null;
    /** Counts the previews asked for, so that a late one does not replace a newer one. */
    private asked = 0;
    /** True while the controls are set from the page, which must not count as a change of it. */
    private filling = false;

    private readonly sources: readonly Source[] = [
        ...(hasCamera()
            ? [{ label: _('Take photo'), iconName: 'camera-photo-symbolic', run: () => this.openCamera() }]
            : []),
        { label: _('Use a scanner'), iconName: 'scanner-symbolic', run: () => this.openScanner() },
        { label: _('Choose photos'), iconName: 'document-open-symbolic', run: () => void this.choosePhotos() },
    ];
    private readonly camera = new ScanCameraPage({
        onPhoto: (photo) => void this.addPhotos([photo]),
        onBack: () => this.showPage(this.current),
        onError: (message) => void this.fail(_('The camera does not work'), message),
    });
    private readonly scanner = new ScanScannerPage({
        onScanner: (url) => void this.scan(url),
        onBack: () => this.showPage(this.current),
    });

    private readonly stack = new Gtk.Stack({ vexpand: true });
    private readonly busyLabel = new Gtk.Label({ cssClasses: ['dim-label'], wrap: true });
    private readonly views = new Gtk.Stack({ vexpand: true });
    private readonly result = new Gtk.Picture({
        contentFit: Gtk.ContentFit.CONTAIN,
        canShrink: true,
        vexpand: true,
        marginTop: 12,
        marginBottom: 12,
        marginStart: 12,
        marginEnd: 12,
        alternativeText: _('The page as it will be saved'),
    });
    private readonly editor = new CornerEditor();
    private readonly notFound = new Adw.Banner({ title: _('No paper was found. Drag the corners into place.') });
    private readonly save = new Gtk.Button({ label: _('Save'), cssClasses: ['suggested-action'], visible: false });
    private readonly cornersToggle = new Gtk.ToggleButton({ label: _('Corners'), tooltipText: _('Change the crop') });
    private readonly look = Gtk.DropDown.new_from_strings(LOOKS.map((look) => LOOK_LABELS[look]));
    private readonly automatic = textButton(_('Automatic'), () => this.setCorners(this.current?.found ?? WHOLE));
    private readonly crop = new Gtk.Revealer();
    private readonly strip = new Gtk.Box({ spacing: 6 });
    private readonly tools = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        marginTop: 6,
        marginBottom: 12,
        marginStart: 12,
        marginEnd: 12,
        visible: false,
    });

    constructor(
        private readonly parent: Gtk.Window,
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly onStored: (outcome: UploadOutcome) => void,
    ) {
        this.build();
        this.connect();
    }

    open(): void {
        this.dialog.present(this.parent);
    }

    private build(): void {
        const start = new Adw.StatusPage({
            iconName: 'camera-photo-symbolic',
            title: _('Scan receipt'),
            description: _('The app finds the paper in the photo, straightens it and reads its text on this device.'),
        });
        const ways = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 12,
            halign: Gtk.Align.CENTER,
        });
        this.sources.forEach(({ label, run }, i) => {
            const button = textButton(label, run);
            button.set_css_classes(i === 0 ? ['suggested-action', 'pill'] : ['pill']);
            ways.append(button);
        });
        start.set_child(ways);

        const busy = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            valign: Gtk.Align.CENTER,
            halign: Gtk.Align.CENTER,
            spacing: 12,
        });
        busy.append(new Adw.Spinner({ widthRequest: 32, heightRequest: 32 }));
        busy.append(this.busyLabel);

        this.views.add_named(this.result, 'result');
        this.views.add_named(this.editor.widget, 'corners');
        const edit = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
        edit.append(this.notFound);
        edit.append(this.views);

        this.stack.add_named(start, 'start');
        this.stack.add_named(this.camera.widget, 'camera');
        this.stack.add_named(this.scanner.widget, 'scanner');
        this.stack.add_named(busy, 'busy');
        this.stack.add_named(edit, 'edit');

        this.crop.set_child(centredRow([this.automatic, textButton(_('Whole photo'), () => this.setCorners(WHOLE))]));
        this.tools.append(this.crop);
        this.tools.append(
            centredRow([
                this.cornersToggle,
                iconButton('object-rotate-left-symbolic', _('Rotate left'), () => this.turn(-1)),
                iconButton('object-rotate-right-symbolic', _('Rotate right'), () => this.turn(1)),
                this.look,
                iconButton('user-trash-symbolic', _('Remove page'), () => void this.removePage()),
            ]),
        );
        this.tools.append(
            new Gtk.ScrolledWindow({
                vscrollbarPolicy: Gtk.PolicyType.NEVER,
                propagateNaturalWidth: true,
                halign: Gtk.Align.CENTER,
                child: this.strip,
            }),
        );

        const header = new Adw.HeaderBar();
        header.pack_end(this.save);
        const toolbar = new Adw.ToolbarView({ content: this.stack });
        toolbar.add_top_bar(header);
        toolbar.add_bottom_bar(this.tools);
        this.dialog.set_child(toolbar);
    }

    private connect(): void {
        this.save.connect('clicked', () => void this.finish());
        this.cornersToggle.connect('toggled', () => this.showView());
        this.look.set_tooltip_text(_('Look of the page'));
        this.look.connect('notify::selected', () => {
            if (this.filling || !this.current) return;
            this.current.edit.look = LOOKS[this.look.get_selected()];
            void this.refresh();
        });
        this.editor.onChanged = (corners) => {
            if (!this.current) return;
            this.current.edit.corners = corners;
            this.notFound.set_revealed(false);
        };
        this.dialog.connect('close-attempt', () => void this.confirmClose());
        this.dialog.connect('closed', () => {
            this.closing.abort();
            this.camera.stop();
            this.worker.close();
        });
    }

    // ── Pages ───────────────────────────────────────────────────────────────────────────────────

    private async choosePhotos(): Promise<void> {
        const filter = new Gtk.FileFilter({ name: _('Photos') });
        filter.add_pixbuf_formats();
        await this.addPhotos(await pickFiles(this.parent, _('Choose photos'), filter));
    }

    private openCamera(): void {
        this.show('camera');
        void this.camera.start();
    }

    private openScanner(): void {
        this.show('scanner');
        void this.scanner.search();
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
        await errorDialog(this.dialog, heading, message);
    }

    /** Add photos as pages. One that cannot be read does not stop the others. */
    async addPhotos(files: readonly (string | Uint8Array)[], { whole = false } = {}): Promise<void> {
        if (files.length === 0) return;
        const failed: string[] = [];
        let added: DraftPage | null = null;
        for (const file of files) {
            this.showBusy(_('Looking for the paper …'));
            try {
                const page = await this.draft.add(file, { whole });
                added ??= page;
            } catch (err) {
                failed.push(errorText(err));
            }
        }
        this.showPage(added ?? this.current);
        if (failed.length > 0) {
            await errorDialog(this.dialog, _('Not every photo could be added'), [...new Set(failed)].join('\n'));
        }
    }

    private async removePage(): Promise<void> {
        const page = this.current;
        if (!page) return;
        const at = this.draft.pages.indexOf(page);
        await this.draft.remove(page);
        this.showPage(this.draft.pages[at] ?? this.draft.pages.at(-1) ?? null);
    }

    private turn(quarters: number): void {
        if (!this.current) return;
        this.current.edit.turn = turnedBy(this.current.edit.turn, quarters);
        this.cornersToggle.set_active(false);
        void this.refresh();
    }

    private setCorners(corners: DraftPage['edit']['corners']): void {
        if (!this.current) return;
        this.current.edit.corners = corners;
        this.notFound.set_revealed(false);
        this.editor.setCorners(corners);
    }

    // ── What is shown ───────────────────────────────────────────────────────────────────────────

    private show(view: View): void {
        if (view !== 'camera') this.camera.stop();
        this.stack.set_visible_child_name(view);
        this.tools.set_visible(view === 'edit');
        this.save.set_visible(view === 'edit');
        this.dialog.set_can_close(view !== 'busy' && this.draft.pages.length === 0);
    }

    private showBusy(text: string): void {
        this.busyLabel.set_label(text);
        this.show('busy');
    }

    private showPage(page: DraftPage | null): void {
        this.current = page;
        this.show(page ? 'edit' : 'start');
        if (!page) return;
        this.filling = true;
        this.look.set_selected(LOOKS.indexOf(page.edit.look));
        this.filling = false;
        this.editor.show(texture(page.photo), page.edit.corners);
        this.automatic.set_sensitive(page.found !== null);
        const undecided = page.unsure && isWhole(page.edit.corners);
        this.notFound.set_revealed(undecided);
        this.fillStrip();
        this.result.set_paintable(null);
        this.cornersToggle.set_active(undecided);
        this.showView();
    }

    /** The page as it will be saved, or the photo with the corners. */
    private showView(): void {
        const corners = this.cornersToggle.get_active();
        this.views.set_visible_child_name(corners ? 'corners' : 'result');
        this.crop.set_reveal_child(corners);
        if (!corners) void this.refresh();
    }

    private async refresh(): Promise<void> {
        const page = this.current;
        if (!page) return;
        const asked = ++this.asked;
        try {
            const picture = await this.draft.preview(page);
            if (asked === this.asked) this.result.set_paintable(texture(picture));
        } catch (err) {
            if (asked === this.asked) await errorDialog(this.dialog, _('Could not show the page'), errorText(err));
        }
    }

    private fillStrip(): void {
        for (let child = this.strip.get_first_child(); child; child = this.strip.get_first_child()) {
            this.strip.remove(child);
        }
        this.draft.pages.forEach((page, i) => {
            const thumb = new Gtk.Picture({ paintable: texture(page.photo), contentFit: Gtk.ContentFit.COVER });
            thumb.set_size_request(THUMB.width, THUMB.height);
            const button = new Gtk.ToggleButton({
                child: thumb,
                active: page === this.current,
                tooltipText: fmt(_('Page {number}'), { number: i + 1 }),
            });
            button.connect('clicked', () => this.showPage(page));
            this.strip.append(button);
        });
        this.strip.append(this.addMenu());
    }

    private addMenu(): Gtk.MenuButton {
        const popover = new Gtk.Popover({ cssClasses: ['menu'] });
        const list = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL });
        for (const source of this.sources) list.append(menuItem(popover, source));
        popover.set_child(list);
        return new Gtk.MenuButton({ iconName: 'list-add-symbolic', tooltipText: _('Add pages'), popover });
    }

    // ── The end ─────────────────────────────────────────────────────────────────────────────────

    private async finish(): Promise<void> {
        const count = this.draft.pages.length;
        try {
            const { pdf, text } = await this.draft.finish((number) =>
                this.showBusy(fmt(_('Reading the text of page {number} of {count} …'), { number, count })),
            );
            this.showBusy(_('Saving …'));
            const now = GLib.DateTime.new_now_local();
            const filename = fmt(_('Scan {date}'), { date: now.format('%Y-%m-%d %H-%M-%S') ?? '' });
            const file = { filename: `${filename}.pdf`, read: () => pdf, text };
            const outcome = await storeReceipts([file], this.entity, this.year);
            if (outcome.stored === 0) throw new Error(outcome.failed[0].reason);
            this.dialog.force_close();
            this.onStored(outcome);
        } catch (err) {
            await this.fail(_('The receipt could not be saved'), errorText(err));
        }
    }

    private async confirmClose(): Promise<void> {
        const discard = await confirmDialog(this.dialog, {
            heading: _('Discard this scan?'),
            body: _('The pages have not been saved yet.'),
            confirmLabel: _('Discard'),
            destructive: true,
        });
        if (discard) this.dialog.force_close();
    }
}

/** The live picture of the camera and a button to take the photo. */

import Gtk from '@girs/gtk-4.0';

import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { Camera } from '../scan/camera.ts';

export interface CameraPageEvents {
    onPhoto(jpeg: Uint8Array): void;
    onBack(): void;
    onError(message: string): void;
}

export class ScanCameraPage {
    readonly widget = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 12, marginBottom: 12 });
    private readonly picture = new Gtk.Picture({
        contentFit: Gtk.ContentFit.CONTAIN,
        canShrink: true,
        vexpand: true,
        alternativeText: _('Picture of the camera'),
    });
    private readonly shutter = new Gtk.Button({ label: _('Take photo'), cssClasses: ['suggested-action', 'pill'] });
    private readonly other = new Gtk.Button({ iconName: 'view-refresh-symbolic', tooltipText: _('Other camera') });
    private camera: Camera | null = null;
    private index = 0;
    /** Counts the attempts to open, so that a camera that opens after the person left is switched off again. */
    private opening = 0;

    constructor(private readonly events: CameraPageEvents) {
        const back = new Gtk.Button({ iconName: 'go-previous-symbolic', tooltipText: _('Back') });
        back.connect('clicked', () => events.onBack());
        this.shutter.connect('clicked', () => this.takePhoto());
        this.other.connect('clicked', () => {
            this.index++;
            void this.start();
        });
        const bar = new Gtk.CenterBox({ marginStart: 12, marginEnd: 12 });
        for (const button of [back, this.other]) button.set_valign(Gtk.Align.CENTER);
        bar.set_start_widget(back);
        bar.set_center_widget(this.shutter);
        bar.set_end_widget(this.other);
        this.widget.append(this.picture);
        this.widget.append(bar);
    }

    async start(): Promise<void> {
        this.stop();
        const attempt = this.opening;
        try {
            const opened = await Camera.open(this.index, (message) => this.events.onError(message));
            if (attempt !== this.opening) return void opened?.camera.stop();
            if (!opened) return this.events.onBack();
            this.camera = opened.camera;
            this.picture.set_paintable(opened.camera.paintable);
            this.other.set_visible(opened.count > 1);
            this.shutter.set_sensitive(true);
        } catch (err) {
            if (attempt === this.opening) this.events.onError(errorText(err));
        }
    }

    stop(): void {
        this.opening++;
        this.shutter.set_sensitive(false);
        this.picture.set_paintable(null);
        this.camera?.stop();
        this.camera = null;
    }

    private takePhoto(): void {
        try {
            const photo = this.camera?.takePhoto();
            if (photo) this.events.onPhoto(photo);
        } catch (err) {
            this.events.onError(errorText(err));
        }
    }
}

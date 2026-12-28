/** <BhScanCameraPage> — the live picture of the camera, to take a photo or to read a QR code. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { readQrCode } from '@steuererklaerung/scan/qr';

import { errorText } from '../error-text.ts';
import { Camera } from '../scan/camera.ts';
import Template from './scan-camera-page.blp?template';

/** How often the picture is searched for a code, in milliseconds, and how large it is then. */
const LOOK_EVERY = 400;
const LOOK_SIZE = 800;

export interface CameraPageEvents {
    /** The person took a photo. Without it there is no button for one. */
    onPhoto?(jpeg: Uint8Array): void;
    /** The camera sees a QR code; called again while it is in the picture. Without it nobody looks for one. */
    onCode?(text: string): void;
    onBack(): void;
    onError(message: string): void;
}

export class BhScanCameraPage extends Gtk.Box {
    static {
        GObject.registerClass(
            { GTypeName: 'BhScanCameraPage', Template, InternalChildren: ['picture', 'shutter', 'other'] },
            this,
        );
    }

    declare private _picture: Gtk.Picture;
    declare private _shutter: Gtk.Button;
    declare private _other: Gtk.Button;

    events: CameraPageEvents | null = null;

    private camera: Camera | null = null;
    private index = 0;
    /** Counts the attempts to open, so that a camera that opens after the person left is switched off again. */
    private opening = 0;
    private look: ReturnType<typeof setInterval> | null = null;

    async start(): Promise<void> {
        this.stop();
        const attempt = this.opening;
        try {
            const opened = await Camera.open(this.index, (message) => this.events?.onError(message));
            if (attempt !== this.opening) return void opened?.camera.stop();
            if (!opened) return this.events?.onBack();
            this.camera = opened.camera;
            this._picture.set_paintable(opened.camera.paintable);
            this._other.set_visible(opened.count > 1);
            this._shutter.set_sensitive(true);
            this._shutter.set_visible(this.events?.onPhoto !== undefined);
            if (this.events?.onCode) this.look = setInterval(() => this.lookForCode(), LOOK_EVERY);
        } catch (err) {
            if (attempt === this.opening) this.events?.onError(errorText(err));
        }
    }

    stop(): void {
        this.opening++;
        if (this.look) clearInterval(this.look);
        this.look = null;
        this._shutter.set_sensitive(false);
        this._picture.set_paintable(null);
        this.camera?.stop();
        this.camera = null;
    }

    private lookForCode(): void {
        const frame = this.camera?.frame(LOOK_SIZE);
        const text = frame && readQrCode(frame);
        if (text) this.events?.onCode?.(text);
    }

    private _onShutter(): void {
        try {
            const photo = this.camera?.takePhoto();
            if (photo) this.events?.onPhoto?.(photo);
        } catch (err) {
            this.events?.onError(errorText(err));
        }
    }

    private _onOther(): void {
        this.index++;
        void this.start();
    }

    private _onBack(): void {
        this.events?.onBack();
    }
}

/** <BhScanCameraPage> — the live picture of the camera and a button to take the photo. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { errorText } from '../error-text.ts';
import { Camera } from '../scan/camera.ts';
import Template from './scan-camera-page.blp?template';

export interface CameraPageEvents {
    onPhoto(jpeg: Uint8Array): void;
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
        } catch (err) {
            if (attempt === this.opening) this.events?.onError(errorText(err));
        }
    }

    stop(): void {
        this.opening++;
        this._shutter.set_sensitive(false);
        this._picture.set_paintable(null);
        this.camera?.stop();
        this.camera = null;
    }

    private _onShutter(): void {
        try {
            const photo = this.camera?.takePhoto();
            if (photo) this.events?.onPhoto(photo);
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

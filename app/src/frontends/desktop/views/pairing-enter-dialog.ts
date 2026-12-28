/** <BhPairingEnterDialog> — takes the code another device shows, typed or by camera, and pairs with it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { readQrCode } from '@steuererklaerung/scan/qr';

import { runAction } from '../../../core/commands/catalog/run.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { cameraApp, hasCamera } from '../scan/camera.ts';
import { showToast } from '../toast.ts';
import type { BhScanCameraPage } from './scan-camera-page.ts';
import './scan-camera-page.ts';
import Template from './pairing-enter-dialog.blp?template';

/** How large a photo is searched for the code. The code seldom fills it. */
const PHOTO_SIZE = 1600;

export interface PairedDevice {
    id: string;
    name: string;
}

export class BhPairingEnterDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhPairingEnterDialog',
                Template,
                InternalChildren: [
                    'pages',
                    'enter_page',
                    'code',
                    'camera_row',
                    'problem',
                    'pair_button',
                    'camera_page',
                ],
            },
            this,
        );
    }

    declare private _pages: Gtk.Stack;
    declare private _enter_page: Gtk.Box;
    declare private _code: Adw.EntryRow;
    declare private _camera_row: Adw.ButtonRow;
    declare private _problem: Gtk.Label;
    declare private _pair_button: Gtk.Button;
    declare private _camera_page: BhScanCameraPage;

    private busy = false;

    constructor(private readonly onPaired: (device: PairedDevice) => void) {
        super();
        this._camera_row.set_visible(hasCamera());
        this._camera_page.events = {
            onCode: (text) => this.onScanned(text),
            onBack: () => this.showEntry(),
            onError: (message) => this.showEntry(message),
        };
        this.connect('closed', () => this._camera_page.stop());
    }

    private get code(): string {
        return (this._code.get_text() ?? '').trim();
    }

    private _onChanged(): void {
        this._pair_button.set_sensitive(!this.busy && this.code !== '');
    }

    private async _onCamera(): Promise<void> {
        if (!cameraApp) {
            this._pages.set_visible_child(this._camera_page);
            return this._camera_page.start();
        }
        try {
            const photo = await cameraApp.takePixels(PHOTO_SIZE);
            const code = photo && readQrCode(photo);
            if (code) this.onScanned(code);
            else if (photo) this.showEntry(_('The photo shows no code. Try again from closer up.'));
        } catch (err) {
            this.showEntry(errorText(err));
        }
    }

    private onScanned(text: string): void {
        this.showEntry();
        this._code.set_text(text);
        void this._onPair();
    }

    /** Back to the entry, with what went wrong. */
    private showEntry(problem = ''): void {
        this._camera_page.stop();
        this._pages.set_visible_child(this._enter_page);
        this._problem.set_label(problem);
        this._problem.set_visible(problem !== '');
    }

    private async _onPair(): Promise<void> {
        const pairingSecret = this.code;
        if (this.busy || pairingSecret === '') return;
        this.busy = true;
        this._pair_button.set_sensitive(false);
        this._problem.set_visible(false);
        try {
            const device = (await runAction('pair_device', { pairingSecret }, { origin: 'desktop' })) as PairedDevice;
            showToast(fmt(_('Paired with {device}'), { device: device.name }));
            this.close();
            this.onPaired(device);
        } catch (err) {
            this._problem.set_label(errorText(err));
            this._problem.set_visible(true);
        } finally {
            this.busy = false;
            this._onChanged();
        }
    }
}

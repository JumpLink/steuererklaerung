/**
 * <BhPairingCodeDialog> — shows a pairing code until a device used it, it expired, or the dialog is
 * closed. The code comes from the running device node (`core/devices/pairing-desk.ts`), whichever
 * process that is.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { DeviceFiles, requestPairing } from '../../../core/devices/index.ts';
import { renderQrDataUrl } from '../../../core/lib/sepa-qr.ts';
import { keepDeviceServiceForPairing } from '../device-service.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { markup } from './markup.ts';
import Template from './pairing-code-dialog.blp?template';

type Request = ReturnType<typeof requestPairing>;

async function qrTexture(text: string): Promise<Gdk.Texture> {
    const url = await renderQrDataUrl(text);
    return Gdk.Texture.new_from_bytes(new GLib.Bytes(GLib.base64_decode(url.slice(url.indexOf(',') + 1))));
}

export class BhPairingCodeDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhPairingCodeDialog',
                Template,
                InternalChildren: ['page', 'content', 'spinner', 'code_box', 'qr'],
            },
            this,
        );
    }

    declare private _page: Adw.StatusPage;
    declare private _content: Gtk.Box;
    declare private _spinner: Adw.Spinner;
    declare private _code_box: Gtk.Box;
    declare private _qr: Gtk.Picture;

    private request: Request | null = null;
    private code = '';
    private gone = false;

    /** Ask for a code and show it. `onEnd` runs once no device can use it any more. */
    openOver(parent: Gtk.Widget, onEnd: () => void): void {
        const release = keepDeviceServiceForPairing();
        try {
            this.request = requestPairing(new DeviceFiles());
        } catch (err) {
            release();
            this.say(errorText(err));
            this.present(parent);
            return;
        }
        // `done` says why there is no code.
        this.request.code.then((offer) => this.showCode(offer)).catch(() => undefined);
        this.request.done
            .then((device) => {
                if (this.gone) return;
                if (!device) return this.say(_('The code has expired. Close this and show a new one.'));
                showToast(fmt(_('Paired with {device}'), { device: device.name }));
                this.close();
            })
            .catch((err: unknown) => {
                if (!this.gone) this.say(errorText(err));
            })
            .finally(() => {
                onEnd();
                release();
            });
        this.present(parent);
    }

    private async showCode({ uri, expiresAt }: Awaited<Request['code']>): Promise<void> {
        const picture = await qrTexture(uri);
        if (this.gone) return;
        this.code = uri;
        this._qr.set_paintable(picture);
        this._spinner.set_visible(false);
        this._code_box.set_visible(true);
        const time = expiresAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        this._page.set_description(
            markup(
                fmt(
                    _(
                        'Enter this code on the other device, under Settings → Devices. It is good for one device until {time}.',
                    ),
                    { time },
                ),
            ),
        );
    }

    /** Words in place of the code. */
    private say(text: string): void {
        this._content.set_visible(false);
        this._page.set_description(markup(text));
    }

    private _onCopy(): void {
        this.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(this.code));
        showToast(_('Copied'));
    }

    private _onClosed(): void {
        this.gone = true;
        this.request?.cancel();
    }
}

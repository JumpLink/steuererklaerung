/**
 * Pairing and joining: one device shows a code, the other one enters it and may then take over the
 * data. The code comes from the running device node (`core/devices/pairing-desk.ts`), whichever process that is.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../core/commands/catalog/run.ts';
import { DeviceFiles, requestPairing } from '../../../core/devices/index.ts';
import { renderQrDataUrl } from '../../../core/lib/sepa-qr.ts';
import { keepDeviceServiceForPairing } from '../device-service.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { markup } from './util.ts';

const QR_SIZE = 280;

function shell(title: string, content: Gtk.Widget, contentHeight: number): Adw.Dialog {
    const dialog = new Adw.Dialog({ title, contentWidth: 420, contentHeight });
    const toolbar = new Adw.ToolbarView();
    toolbar.add_top_bar(new Adw.HeaderBar());
    toolbar.set_content(content);
    dialog.set_child(toolbar);
    return dialog;
}

/** Show a code until a device used it, it expired, or the dialog is closed. */
export function openShowCodeDialog(parent: Gtk.Widget, onEnd: () => void): void {
    const page = new Adw.StatusPage({
        title: _('Pair a device'),
        description: _('The code is on its way …'),
        child: new Adw.Spinner({ widthRequest: 32, heightRequest: 32, halign: Gtk.Align.CENTER }),
    });
    const dialog = shell(_('Pairing code'), page, 620);
    const release = keepDeviceServiceForPairing();
    let request: ReturnType<typeof requestPairing>;
    try {
        request = requestPairing(new DeviceFiles());
    } catch (err) {
        release();
        page.set_child(null);
        page.set_description(markup(errorText(err)));
        dialog.present(parent);
        return;
    }
    let open = true;
    dialog.connect('closed', () => {
        open = false;
        request.cancel();
    });
    request.code
        .then(async ({ uri, expiresAt }) => {
            const picture = await qrPicture(uri);
            if (!open) return;
            page.set_description(
                markup(
                    fmt(
                        _(
                            'Enter this code on the other device, under Settings → Devices. It is good for one device until {time}.',
                        ),
                        { time: expiresAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
                    ),
                ),
            );
            page.set_child(codeBox(uri, picture));
        })
        .catch(() => undefined); // `done` says why there is no code.
    request.done
        .then((device) => {
            if (!open) return;
            if (device) {
                showToast(fmt(_('Paired with {device}'), { device: device.name }));
                dialog.close();
            } else {
                page.set_child(null);
                page.set_description(_('The code has expired. Close this and show a new one.'));
            }
        })
        .catch((err: unknown) => {
            if (!open) return;
            page.set_child(null);
            page.set_description(markup(errorText(err)));
        })
        .finally(() => {
            onEnd();
            release();
        });
    dialog.present(parent);
}

function codeBox(uri: string, picture: Gtk.Widget): Gtk.Widget {
    const copy = new Gtk.Button({ label: _('Copy code'), halign: Gtk.Align.CENTER });
    copy.add_css_class('pill');
    copy.connect('clicked', () => {
        copy.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(uri));
        showToast(_('Copied'));
    });
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 18 });
    box.append(picture);
    box.append(copy);
    return box;
}

async function qrPicture(text: string): Promise<Gtk.Widget> {
    const url = await renderQrDataUrl(text);
    const bytes = new GLib.Bytes(GLib.base64_decode(url.slice(url.indexOf(',') + 1)));
    const picture = new Gtk.Picture({
        paintable: Gdk.Texture.new_from_bytes(bytes),
        widthRequest: QR_SIZE,
        heightRequest: QR_SIZE,
        halign: Gtk.Align.CENTER,
        alternativeText: _('Pairing code as a QR code'),
    });
    return picture;
}

/** Enter the code another device shows. */
export function openEnterCodeDialog(
    parent: Gtk.Widget,
    onPaired: (device: { id: string; name: string }) => void,
): void {
    const entry = new Adw.EntryRow({ title: _('Pairing code') });
    const group = new Adw.PreferencesGroup({
        description: _(
            'On the other device open Settings → Devices and show a pairing code. On a server run “steuer serve --pair”.',
        ),
    });
    group.add(entry);
    const problem = new Gtk.Label({ wrap: true, xalign: 0, visible: false });
    problem.add_css_class('error');
    const pair = new Gtk.Button({ label: _('Pair'), halign: Gtk.Align.CENTER, sensitive: false });
    pair.add_css_class('suggested-action');
    pair.add_css_class('pill');
    const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 18,
        marginTop: 12,
        marginBottom: 24,
        marginStart: 18,
        marginEnd: 18,
    });
    box.append(group);
    box.append(problem);
    box.append(pair);
    const dialog = shell(_('Enter a pairing code'), box, 300);

    let busy = false;
    const start = (): void => {
        const pairingSecret = entry.get_text().trim();
        if (busy || pairingSecret === '') return;
        busy = true;
        pair.set_sensitive(false);
        problem.set_visible(false);
        runAction('pair_device', { pairingSecret }, { origin: 'desktop' })
            .then((answer) => {
                const device = answer as { id: string; name: string };
                showToast(fmt(_('Paired with {device}'), { device: device.name }));
                dialog.close();
                onPaired(device);
            })
            .catch((err: unknown) => {
                problem.set_label(errorText(err));
                problem.set_visible(true);
            })
            .finally(() => {
                busy = false;
                pair.set_sensitive(entry.get_text().trim() !== '');
            });
    };
    entry.connect('changed', () => pair.set_sensitive(!busy && entry.get_text().trim() !== ''));
    entry.connect('entry-activated', start);
    pair.connect('clicked', start);
    dialog.present(parent);
}

/** Ask whether this device takes over the data of a paired one, and as what. */
export function openJoinDialog(parent: Gtk.Widget, device: { id: string; name: string }, onEnd: () => void): void {
    const dialog = new Adw.AlertDialog({
        heading: fmt(_('Use the data of {device}?'), { device: device.name }),
        body: _(
            'This device then shows a copy of its data. What is here now is backed up first and then replaced.\n\nA server is always on, keeps older copies and passes the data on to your other devices.',
        ),
    });
    dialog.add_response('cancel', _('Cancel'));
    dialog.add_response('server', _('As a server'));
    dialog.add_response('client', _('Use the data'));
    dialog.set_response_appearance('client', Adw.ResponseAppearance.DESTRUCTIVE);
    dialog.set_default_response('cancel');
    dialog.set_close_response('cancel');
    dialog.connect('response', (_dialog, role) => {
        if (role !== 'client' && role !== 'server') return;
        showToast(_('Backing up …'));
        runAction('join_device', { device: device.id, role }, { origin: 'desktop' })
            .then(() => showToast(_('Backed up. The data arrives in the background.')))
            .catch((err: unknown) => errorDialog(parent, _('That did not work'), errorText(err)))
            .finally(onEnd);
    });
    dialog.present(parent);
}

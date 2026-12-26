/** The files of an invoice: open or save its PDF, save its XRechnung. */

import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import Gtk from '@girs/gtk-4.0';

import { loadInvoicePdf, loadInvoiceXml } from '../../../core/presenters/rechnungen.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { errorDialog } from './dialogs.ts';
import { saveFileViaDialog } from './util.ts';

interface InvoiceRef {
    entityId: string;
    id: string;
}

function windowOf(widget: Gtk.Widget): Gtk.Window | null {
    const root = widget.get_root();
    return root instanceof Gtk.Window ? root : null;
}

export function openUri(parent: Gtk.Widget, uri: string): void {
    new Gtk.UriLauncher({ uri }).launch(windowOf(parent), null, () => {});
}

/** Another program opens a copy in the cache. */
function writeCache(filename: string, bytes: Uint8Array): Gio.File {
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'steuererklaerung', 'rechnungen']);
    GLib.mkdir_with_parents(dir, 0o755);
    const path = GLib.build_filenamev([dir, filename]);
    GLib.file_set_contents(path, bytes);
    return Gio.File.new_for_path(path);
}

export async function openInvoicePdf(parent: Gtk.Widget, invoice: InvoiceRef, how: 'open' | 'save'): Promise<void> {
    try {
        const file = await loadInvoicePdf(invoice.entityId, invoice.id);
        if (!file) return;
        if (file.kind === 'url') openUri(parent, file.url);
        else if (how === 'save') saveFileViaDialog(parent, file.filename, file.bytes, _('Invoice'));
        else
            new Gtk.FileLauncher({ file: writeCache(file.filename, file.bytes) }).launch(
                windowOf(parent),
                null,
                () => {},
            );
    } catch (err) {
        await errorDialog(parent, _('PDF not available'), errorText(err));
    }
}

export async function saveInvoiceXml(parent: Gtk.Widget, invoice: InvoiceRef): Promise<void> {
    try {
        const file = await loadInvoiceXml(invoice.entityId, invoice.id);
        if (file?.kind === 'bytes') saveFileViaDialog(parent, file.filename, file.bytes, 'XRechnung');
    } catch (err) {
        await errorDialog(parent, _('XRechnung not available'), errorText(err));
    }
}

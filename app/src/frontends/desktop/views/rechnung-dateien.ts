/** The files of an invoice: open or save its PDF, save its XRechnung. */

import Gtk from '@girs/gtk-4.0';

import { loadInvoicePdf, loadInvoiceXml } from '../../../core/presenters/rechnungen.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { openCopy, windowOf } from './datei-oeffnen.ts';
import { errorDialog } from './dialogs.ts';
import { saveFileViaDialog } from './util.ts';

interface InvoiceRef {
    entityId: string;
    id: string;
}

export function openUri(parent: Gtk.Widget, uri: string): void {
    new Gtk.UriLauncher({ uri }).launch(windowOf(parent), null, () => {});
}

export async function openInvoicePdf(parent: Gtk.Widget, invoice: InvoiceRef, how: 'open' | 'save'): Promise<void> {
    try {
        const file = await loadInvoicePdf(invoice.entityId, invoice.id);
        if (!file) return;
        if (file.kind === 'url') openUri(parent, file.url);
        else if (how === 'save') saveFileViaDialog(parent, file.filename, file.bytes, _('Invoice'));
        else openCopy(parent, 'rechnungen', file.filename, file.bytes);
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

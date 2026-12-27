/**
 * <BhRechnungsartRow> — whether an incoming invoice is an e-invoice or another one, and why.
 *
 * That is read from the file itself (core/invoices/e-rechnung), never by an AI, so the row can say it plainly:
 * a data set the app read exactly, or an invoice whose fields must come from a person or the AI. An invoice the
 * entity sent itself has no such row.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { invoiceKindLabel } from '../../../core/invoices/e-rechnung/classify.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import Template from './rechnungsart-row.blp?template';

export class BhRechnungsartRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhRechnungsartRow', Template, InternalChildren: ['icon', 'help'] }, this);
    }

    declare private _icon: Gtk.Image;
    declare private _help: BhGlossaryHelp;

    fill(doc: Pick<DmsDocument, 'invoiceKind' | 'invoiceKindReason' | 'direction'>): void {
        const kind = doc.direction === 'outgoing' ? null : doc.invoiceKind;
        this.set_visible(Boolean(kind));
        if (!kind) return;
        const exact = kind === 'e-rechnung';
        this.set_title(invoiceKindLabel(kind));
        this.set_subtitle(doc.invoiceKindReason ?? '');
        this._icon.set_from_icon_name(exact ? 'object-select-symbolic' : 'text-x-generic-symbolic');
        this._icon.set_css_classes([exact ? 'success' : 'dim-label']);
        this._help.explain(kind);
    }
}

/** Short label for a list row's subtitle, or null. */
export function rechnungsartLabel(doc: Pick<DmsDocument, 'invoiceKind' | 'direction'>): string | null {
    if (!doc.invoiceKind || doc.direction === 'outgoing') return null;
    return invoiceKindLabel(doc.invoiceKind);
}

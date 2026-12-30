/** <BhKontaktRow> — one contact: name, how to reach it, what is still open, and where it is linked. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import { contactDisplayName } from '@steuererklaerung/store/model';

import { eur } from '../../../core/lib/format.ts';
import { humanizeKey } from '../../../core/lib/qonto-categories.ts';
import type { Contact } from '../data/contacts.ts';
import { _, fmt } from '../i18n.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { phoneSubtitleLines } from '../widgets/phone-rules.ts';
import { phoneRowActions } from '../widgets/responsive.ts';
import Template from './kontakt-row.blp?template';

const KIND_LABEL: Record<string, string> = {
    company: _('Company'),
    individual: _('Individual'),
    freelancer: _('Freelancer'),
    organization: _('Organisation'),
};

/** The names of the services a contact can be linked to. */
export const SYSTEM_LABEL: Record<string, string> = { qonto: 'Qonto', paperless: 'Paperless' };

export class BhKontaktRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontaktRow',
                Template,
                InternalChildren: ['avatar', 'cluster', 'open_amount', 'customer', 'supplier'],
            },
            this,
        );
    }

    declare private _avatar: Adw.Avatar;
    declare private _cluster: Adw.WrapBox;
    declare private _open_amount: Gtk.Label;
    declare private _customer: Gtk.Label;
    declare private _supplier: Gtk.Label;

    /** `open` is what this customer still owes, 0 when nothing or not known yet. */
    constructor(
        c: Contact,
        open: number,
        private readonly actions: { edit: () => void; remove: () => void },
    ) {
        super();
        const name = contactDisplayName(c);
        this.set_title(name);
        this.set_subtitle(
            [
                KIND_LABEL[c.kind] ?? humanizeKey(c.kind),
                c.email,
                c.vatNumber ? fmt(_('VAT ID {number}'), { number: c.vatNumber }) : null,
                [c.zip, c.city].filter(Boolean).join(' ') || null,
            ]
                .filter(Boolean)
                .join(' · '),
        );
        this._avatar.set_text(name);
        this.showOpen(open);
        this._customer.set_visible(c.isCustomer);
        this._supplier.set_visible(c.isSupplier);
        let last: Gtk.Widget = this._supplier;
        for (const { system } of c.links) {
            const label = SYSTEM_LABEL[system] ?? system;
            const link = new Gtk.Label({ label, cssClasses: ['caption', 'dim-label'], valign: Gtk.Align.CENTER });
            this._cluster.insert_child_after(link, last);
            last = link;
        }
        // With one button there is nothing to fold away; this gives it the size of a thumb on a phone.
        phoneRowActions(this._cluster);
        onNarrow(this, (narrow) => this.set_subtitle_lines(narrow ? phoneSubtitleLines(true) : 0));
        this.connect('activated', () => this.actions.edit());
    }

    /** Say what this customer still owes, once it is known. */
    showOpen(open: number): void {
        this._open_amount.set_visible(open > 0.005);
        this._open_amount.set_label(fmt(_('{amount} open'), { amount: eur(open) }));
    }

    private _onDelete(): void {
        this.actions.remove();
    }
}

/** <BhVertragDokumentRow> — one document of a contract; its data can be read out, or it is detached. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate } from '../../../core/lib/format.ts';
import type { ContractDetailView } from '../../../core/presenters/contracts.ts';
import { contractExtractionAvailable } from '../data/contract-extract.ts';
import { _, fmt } from '../i18n.ts';
import { DOCUMENT_ROLE_LABEL } from './vertrag-labels.ts';
import Template from './vertrag-dokument-row.blp?template';

export class BhVertragDokumentRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhVertragDokumentRow', Template, InternalChildren: ['read', 'detach'] },
            this,
        );
    }

    declare private _read: Gtk.Button;
    declare private _detach: Gtk.Button;

    constructor(
        { documentRef: ref, role, linkedAt }: ContractDetailView['detail']['documents'][number],
        private readonly actions: { read: () => void; detach: () => void },
    ) {
        super();
        this.set_title(ref);
        this.set_subtitle(
            fmt(_('{role} · attached {date}'), {
                role: DOCUMENT_ROLE_LABEL[role],
                date: deDate(linkedAt.slice(0, 10)),
            }),
        );
        // Only with the AI on: the action is there or it is not, rather than explaining itself after
        // being pressed. Without it the same fields are typed in the form.
        this._read.set_visible(contractExtractionAvailable());
        this._read.set_tooltip_text(
            fmt(_('Read term and price from {ref} — you confirm each field afterwards'), { ref }),
        );
        this._detach.set_tooltip_text(fmt(_('Detach document {ref} from the contract'), { ref }));
    }

    private _onRead(): void {
        this.actions.read();
    }

    private _onDetach(): void {
        this.actions.detach();
    }
}

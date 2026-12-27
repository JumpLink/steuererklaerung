/** <BhVertragKandidatRow> — one booking that may be a payment of the contract, and the decision about it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { ContractCandidate } from '../../../core/contracts/contracts.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { _, fmt } from '../i18n.ts';
import { MATCH_VIA_LABEL } from './vertrag-labels.ts';
import Template from './vertrag-kandidat-row.blp?template';

/** `null` takes a decision back; the booking is a candidate again. */
export type KandidatDecision = 'linked' | 'rejected' | null;

export class BhVertragKandidatRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVertragKandidatRow',
                Template,
                InternalChildren: ['amount', 'linked', 'unlink', 'link', 'reject'],
            },
            this,
        );
    }

    declare private _amount: Gtk.Label;
    declare private _linked: Gtk.Label;
    declare private _unlink: Gtk.Button;
    declare private _link: Gtk.Button;
    declare private _reject: Gtk.Button;

    constructor(
        cand: ContractCandidate,
        private readonly decide: (decision: KandidatDecision) => void,
    ) {
        super();
        this.set_title(cand.counterparty?.trim() || cand.txId);
        this.set_subtitle(
            [
                deDate(cand.bookingDate),
                fmt(_('via {key}'), { key: MATCH_VIA_LABEL[cand.via] }),
                cand.inAmountWindow ? null : _('amount differs'),
                cand.accountKey,
            ]
                .filter(Boolean)
                .join(' · '),
        );
        this._amount.set_label(eur(cand.amount));
        if (cand.amount < 0) this._amount.add_css_class('error');
        this._linked.set_visible(cand.linked);
        this._unlink.set_visible(cand.linked);
        this._link.set_visible(!cand.linked);
        this._reject.set_visible(!cand.linked);
        // Every row has the same buttons, so the tooltip says which booking it is about.
        for (const [button, tooltip] of [
            [this._unlink, _('Drop the decision — the booking stays a candidate')],
            [this._link, _('Record this booking as a payment of the contract')],
            [this._reject, _('Leave this booking out of the contract for good')],
        ] as const)
            button.set_tooltip_text(`${tooltip}: ${cand.bookingDate}`);
    }

    private _onUnlink(): void {
        this.decide(null);
    }

    private _onLink(): void {
        this.decide('linked');
    }

    private _onReject(): void {
        this.decide('rejected');
    }
}

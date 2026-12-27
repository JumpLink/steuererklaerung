/**
 * „Gehört das zu dieser Zahlung?" (Idee 9) — the group the booking detail and the „Zu prüfen" queue
 * show for an incoming payment that may refund an earlier debit: the best candidate beside the
 * question, Ja / Nein, and „Andere Zahlung wählen …" when there is more than one. „Ja" makes the
 * refund inherit the original's category and VAT rate; „Nein" hides that candidate for good.
 *
 * The group fills itself asynchronously and stays hidden while there is nothing to ask.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { ErstattungKandidatView } from '../../../core/presenters/erstattungen.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { linkRefund, rejectRefundCandidate, type RefundPair } from '../data/refunds.ts';
import { reads } from '../read/index.ts';
import type { AppEntity } from '../entities.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { markup } from './util.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { BhErstattungAuswahlDialog } from './erstattung-auswahl-dialog.ts';
import Template from './erstattung-group.blp?template';
import './next-row.ts';
import type { BhNextRow } from './next-row.ts';

function kandidatSub(k: ErstattungKandidatView): string {
    const art = k.exakt
        ? _('same amount')
        : fmt(_('partial refund — {amount} € still open'), { amount: fmtDe(k.offen) });
    return `${k.category} · ${art}${k.zweckTreffer ? ` · ${_('reference matches')}` : ''}`;
}

export class BhErstattungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhErstattungGroup',
                Template,
                InternalChildren: ['help', 'candidate', 'no', 'yes', 'others'],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _candidate: Adw.ActionRow;
    declare private _no: Gtk.Button;
    declare private _yes: Gtk.Button;
    declare private _others: BhNextRow;

    private opener!: Gtk.Widget;
    private entity!: AppEntity;
    private year = 0;
    private txId = '';
    private onChanged: (what: string) => void = () => {};
    private kandidaten: ErstattungKandidatView[] = [];
    private busy = false;

    /**
     * Look for the payment this booking may refund; the group shows up once a candidate is found.
     * `onChanged` runs after „Ja" or „Nein" (the caller reloads; the EÜR changed on „Ja").
     */
    ask(opener: Gtk.Widget, entity: AppEntity, year: number, txId: string, onChanged: (what: string) => void): this {
        this.opener = opener;
        this.entity = entity;
        this.year = year;
        this.txId = txId;
        this.onChanged = onChanged;
        this._help.explain('erstattung');
        reads
            .erstattungFrage(entity, year, txId)
            .then((frage) => this.fill(frage.kandidaten))
            .catch((err: unknown) => {
                console.error(`[app] Erstattung ${txId}: ${err instanceof Error ? err.message : err}`);
            });
        return this;
    }

    private fill(kandidaten: ErstattungKandidatView[]): void {
        const best = kandidaten[0];
        if (!best) return;
        this.kandidaten = kandidaten;
        this._candidate.set_title(markup(best.zeile));
        this._candidate.set_subtitle(markup(kandidatSub(best)));
        this._no.set_tooltip_text(fmt(_('Does not belong to: {booking}'), { booking: best.zeile }));
        this._yes.set_tooltip_text(fmt(_('Belongs to: {booking}'), { booking: best.zeile }));
        const n = kandidaten.length;
        this._others.set_visible(n > 1);
        // markup-ok: numbers / catalogue text only
        this._others.set_subtitle(fmt(_n('{n} candidate', '{n} candidates', n), { n }));
        this.set_visible(true);
    }

    private _onYes(): void {
        this.link(this.kandidaten[0]);
    }

    private _onNo(): void {
        const { id } = this.kandidaten[0];
        this.run(_('Not assigned'), () => rejectRefundCandidate(this.pair(id)));
    }

    private _onOthers(): void {
        new BhErstattungAuswahlDialog(
            this.kandidaten.map((k) => ({ line: k.zeile, subtitle: kandidatSub(k), pick: () => this.link(k) })),
        ).present(this.opener);
    }

    private pair(originalId: string): RefundPair {
        return { entity: this.entity, year: this.year, txId: this.txId, originalId };
    }

    /** The refund belongs to this payment. */
    private link(k: ErstattungKandidatView): void {
        this.run(fmt(_('Refund assigned: {category}'), { category: k.category }), () => linkRefund(this.pair(k.id)));
    }

    private run(what: string, write: () => Promise<unknown>): void {
        if (this.busy) return;
        this.busy = true;
        write()
            .then(() => {
                showToast(what);
                this.onChanged(what);
            })
            .catch((err) => errorDialog(this.opener, _('Refund'), errorText(err)))
            .finally(() => {
                this.busy = false;
            });
    }
}

/**
 * <BhSerieRow> — one recurring cost: what it comes to, what was decided about it, and its payments inside.
 *
 * Amount and buttons are one cluster that may wrap: as separate suffixes they set a floor of 395 px
 * for the row and pushed it past the edge of a phone. On a wide view the cluster keeps its natural
 * width, see {@link pinnableCluster}.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { abstandText } from '../../../core/elster/laufende-kosten.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type { LaufendeKosten } from '../../../core/presenters/laufende-kosten.ts';
import { _, _n, fmt } from '../i18n.ts';
import { overflowLabel, pinnableCluster } from '../widgets/responsive.ts';
import { BhAmountNextRow } from './amount-next-row.ts';
import Template from './serie-row.blp?template';

type Status = LaufendeKosten['status'];

export interface SerieActions {
    decide: (status: Status) => void;
    correct: () => void;
    openPayment: (id: string, date: string) => void;
}

function untertitel(k: LaufendeKosten, art: LaufendeKosten['status']): string {
    const teile = [abstandText(k.abstand), fmt(_('last {date}'), { date: deDate(k.zuletzt) })];
    if (art === 'bestaetigt' || art === 'vorschlag') {
        teile.push(
            k.aktiv
                ? fmt(_('next {date}'), { date: deDate(k.naechste) })
                : _('ended? — no payment for more than 1.5 intervals'),
        );
    }
    teile.push(fmt(_n('{n} payment', '{n} payments', k.zahlungen.length), { n: k.zahlungen.length }));
    const p = k.preisaenderung;
    if (p)
        teile.push(
            fmt(_('price change on {date}: {from} → {to}'), {
                date: deDate(p.datum),
                from: eur(p.von),
                to: eur(p.auf),
            }),
        );
    if (k.korrigiert)
        teile.push(
            fmt(_('corrected (detected: {interval}, {amount})'), {
                interval: abstandText(k.erkannterAbstand),
                amount: eur(k.letzterBetrag),
            }),
        );
    return teile.join(' · ');
}

export class BhSerieRow extends Adw.ExpanderRow {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSerieRow',
                Template,
                InternalChildren: ['cluster', 'take_back', 'decline', 'end', 'correct', 'confirm', 'amount'],
            },
            this,
        );
    }

    declare private _cluster: Adw.WrapBox;
    declare private _take_back: Gtk.Button;
    declare private _decline: Gtk.Button;
    declare private _end: Gtk.Button;
    declare private _correct: Gtk.Button;
    declare private _confirm: Gtk.Button;
    declare private _amount: Gtk.Label;
    /** Tell the row whether the view is narrow, where its buttons may wrap. */
    readonly setNarrow: (narrow: boolean) => void;

    constructor(
        k: LaufendeKosten,
        status: Status,
        private readonly actions: SerieActions,
    ) {
        super();
        this.set_title(k.empfaenger);
        this.set_subtitle(untertitel(k, status));
        this._amount.set_label(eur(k.betrag));

        const open = status === 'vorschlag';
        const confirmed = status === 'bestaetigt';
        if (confirmed) this._amount.add_css_class('heading');
        this._take_back.set_visible(!open);
        this._decline.set_visible(open);
        this._end.set_visible(open && !k.aktiv);
        this._correct.set_visible(open || confirmed);
        if (confirmed) this._correct.add_css_class('flat');
        this._confirm.set_visible(open);
        // Every row has these buttons, so the tooltip names the row. The menu of a phone belongs to
        // one row already: there an icon goes by the bare verb.
        overflowLabel(this._correct, _('Correct'));
        for (const button of [this._take_back, this._decline, this._end, this._correct, this._confirm])
            button.set_tooltip_text(`${button.get_tooltip_text()}: ${k.empfaenger}`);
        this.setNarrow = pinnableCluster(this._cluster);

        for (const { id, datum, betrag } of [...k.zahlungen].reverse())
            this.add_row(
                new BhAmountNextRow({
                    title: deDate(datum),
                    subtitle: k.empfaenger,
                    amount: eur(-betrag),
                    open: () => actions.openPayment(id, datum),
                }),
            );
    }

    private _onConfirm(): void {
        this.actions.decide('bestaetigt');
    }

    private _onCorrect(): void {
        this.actions.correct();
    }

    private _onEnd(): void {
        this.actions.decide('beendet');
    }

    private _onDecline(): void {
        this.actions.decide('abgelehnt');
    }

    private _onTakeBack(): void {
        this.actions.decide('vorschlag');
    }
}

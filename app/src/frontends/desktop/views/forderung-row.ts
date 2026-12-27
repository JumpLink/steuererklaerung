/** <BhForderungRow> — one open invoice: when it is due, what was reminded, when it lapses, and what is still owed. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import type { OffenerPosten } from '../../../core/invoices/forderungen.ts';
import { mahnstufeLabel } from '../../../core/invoices/mahnung-text.ts';
import { _, _n, fmt } from '../i18n.ts';
import Template from './forderung-row.blp?template';

export const tage = (n: number): string =>
    fmt(_n('{days} day', '{days} days', Math.abs(n) === 1 ? 1 : 2), { days: n.toLocaleString('de-DE') });

/** „Handeln bis …" / „vermutlich verjährt seit …" for one open item; null without any date to compute from. */
function verjaehrungText(p: OffenerPosten): string | null {
    const v = p.verjaehrung;
    if (!v) return null;
    if (v.status === 'verjaehrt') return fmt(_('presumably time-barred since {date}'), { date: deDate(v.handelnBis) });
    const bis = fmt(_('act by {date}'), { date: deDate(v.handelnBis) });
    return v.status === 'bald' ? `${bis} ${_('(soon)')}` : bis;
}

function dueText({ dueDate, tageUeberfaellig }: OffenerPosten): string {
    if (tageUeberfaellig != null && tageUeberfaellig > 0)
        return fmt(_('{days} overdue'), { days: tage(tageUeberfaellig) });
    return dueDate ? _('not due yet') : _('no due date');
}

function reminderText(p: OffenerPosten): string {
    const sent = p.letzteMahnungAm ? ` ${fmt(_('(sent {date})'), { date: deDate(p.letzteMahnungAm) })}` : '';
    return [
        mahnstufeLabel(p.mahnstufe) + sent,
        p.entworfenStufe ? fmt(_('stage {n} drafted, not marked as sent'), { n: p.entworfenStufe }) : null,
        p.mahnungFaellig ? fmt(_('stage {n} is due'), { n: String(p.naechsteStufe) }) : null,
    ]
        .filter(Boolean)
        .join(' · ');
}

export class BhForderungRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhForderungRow', Template, InternalChildren: ['amount', 'remind'] }, this);
    }

    declare private _amount: Gtk.Label;
    declare private _remind: Gtk.Button;

    constructor(
        p: OffenerPosten,
        private readonly remind: () => void,
    ) {
        super();
        const invoice = p.nummer ?? p.rechnungId;
        const overdue = p.tageUeberfaellig ?? 0;
        this.set_title(`${invoice} · ${p.kunde}`);
        this.set_subtitle(
            [
                p.dueDate ? `${fmt(_('due {date}'), { date: deDate(p.dueDate) })} · ${dueText(p)}` : dueText(p),
                p.bezahlt > 0
                    ? fmt(_('{paid} of {total} received'), { paid: eur(p.bezahlt), total: eur(p.brutto) })
                    : null,
                reminderText(p),
                verjaehrungText(p),
            ]
                .filter(Boolean)
                .join('\n'),
        );
        this._amount.set_label(eur(p.offen));
        if (overdue > 90) this._amount.add_css_class('error');
        this._remind.set_visible(overdue > 0);
        this._remind.set_tooltip_text(fmt(_('Draft a reminder: {invoice}'), { invoice }));
        if (p.mahnungFaellig) this._remind.add_css_class('suggested-action');
    }

    private _onRemind(): void {
        this.remind();
    }
}

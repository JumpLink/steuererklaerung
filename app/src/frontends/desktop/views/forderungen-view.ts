/**
 * <BhForderungenView> — the „Offene Forderungen" tab of the Rechnungen hub (Idee 12).
 *
 * Open invoices by age (with the sum per customer inside each customer), every open invoice with its
 * Mahnstufe and the presumed Verjährung and a „Mahnung entwerfen" that opens the draft, and how each
 * customer pays (days after the due date: mean, worst case, trend). Everything comes from the app's
 * own invoices and the credits matched to them; nothing is sent from here.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './forderungen-view.blp?template';
import {
    alterKlassen,
    forderungenTitel,
    type KundenVerhalten,
    type OffenerPosten,
    ueberfaellige,
} from '../../../core/invoices/forderungen.ts';
import type { ForderungenUebersicht } from '../../../core/presenters/forderungen.ts';
import type { AppEntity } from '../entities.ts';
import { reads } from '../read/index.ts';
import { eur } from '../../../core/lib/format.ts';
import { GroupRows, LoadToken, applyScrollHook, loadIntoStack } from './util.ts';
import { BhAmountExpanderRow } from './amount-expander-row.ts';
import { BhAmountRow } from './amount-row.ts';
import { BhForderungRow, tage } from './forderung-row.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { BhMahnungDialog } from './mahnung-dialog.ts';
import { BhTextRow } from './text-row.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { _, _n, fmt } from '../i18n.ts';

function trendText(trend: 'langsamer' | 'schneller' | 'gleich'): string {
    if (trend === 'langsamer') return _('pays later and later');
    if (trend === 'schneller') return _('pays earlier and earlier');
    return _('steady');
}

/** „12,4 Tage nach Fälligkeit", or „… vor" for a customer that pays early on average. */
function mittelText(n: number): string {
    return n >= 0
        ? fmt(_('{days} after the due date'), { days: tage(n) })
        : fmt(_('{days} before the due date'), { days: tage(-n) });
}

function behaviourText(v: KundenVerhalten): string {
    return [
        `Ø ${mittelText(v.mittel)}`,
        fmt(_('worst case {value}'), { value: mittelText(v.schlimmster) }),
        fmt(_('{n} paid'), { n: v.anzahl }),
        v.trend ? fmt(_('Trend: {trend}'), { trend: trendText(v.trend) }) : null,
    ]
        .filter(Boolean)
        .join(' · ');
}

const invoiceCount = (n: number): string => fmt(_n('{n} invoice', '{n} invoices', n), { n });

export class BhForderungenView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _nothing: BhLeerHinweis;
    declare private _overview: Gtk.Box;
    declare private _kpis: BhKpiReihe;
    declare private _ages: Adw.PreferencesGroup;
    declare private _ages_total: BhAmountRow;
    declare private _open_invoices: Adw.PreferencesGroup;
    declare private _help: Gtk.Box;
    declare private _reminder_help: BhGlossaryHelp;
    declare private _limitation_help: BhGlossaryHelp;
    declare private _all_paid: BhLeerHinweis;
    declare private _presumably_paid: Adw.PreferencesGroup;
    declare private _behaviour: Adw.PreferencesGroup;
    declare private _no_behaviour: BhLeerHinweis;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhForderungenView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'scroller',
                    'nothing',
                    'overview',
                    'kpis',
                    'ages',
                    'ages_total',
                    'open_invoices',
                    'help',
                    'reminder_help',
                    'limitation_help',
                    'all_paid',
                    'presumably_paid',
                    'behaviour',
                    'no_behaviour',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private year = 0;
    private readonly ages: GroupRows;
    private readonly openInvoices: GroupRows;
    private readonly presumablyPaid: GroupRows;
    private readonly behaviour: GroupRows;

    constructor() {
        super();
        this.ages = new GroupRows(this._ages, [this._ages_total]);
        this.openInvoices = new GroupRows(this._open_invoices);
        this.presumablyPaid = new GroupRows(this._presumably_paid);
        this.behaviour = new GroupRows(this._behaviour);
    }

    reload(entity: AppEntity, year: number): void {
        this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Open receivables could not be loaded'),
            load: () => reads.claims(entity.id),
            fill: (page) => {
                if (page.block !== null) {
                    this._error_page.set_title(_('No outgoing invoices'));
                    this._error_page.set_description(page.block);
                    this._error_page.set_child(null);
                    return 'error';
                }
                const u = page.claims;
                this.render(entity, u);
                applyScrollHook(this._scroller);
                if (process.env.STEUER_APP_DEBUG) {
                    console.error(`[app] Forderungen ok: ${u.posten.length} offen, ${u.verhalten.length} Kunden`);
                }
            },
        });
    }

    private render(entity: AppEntity, u: ForderungenUebersicht): void {
        const { posten, verhalten, vermutlichBezahlt } = u;
        const nothing = posten.length === 0 && verhalten.length === 0 && vermutlichBezahlt.length === 0;
        this._nothing.set_visible(nothing);
        this._overview.set_visible(!nothing);

        const { summe, anzahl } = u.alter.gesamt;
        const overdue = ueberfaellige(posten);
        this._kpis.fill([
            { label: _('Open'), value: eur(summe), sub: invoiceCount(anzahl) },
            {
                label: _('Overdue'),
                value: eur(overdue.reduce((s, p) => s + p.offen, 0)),
                accent: overdue.length ? 'error' : undefined,
                sub: forderungenTitel(overdue.length),
            },
            {
                label: _('Reminder due'),
                value: String(posten.filter((p) => p.mahnungFaellig).length),
                sub: _('next stage due'),
            },
        ]);

        this.ages.fill(this.ageRows(u));
        this._ages_total.fill({}, eur(summe), 'heading');

        this._reminder_help.explain('mahnstufe');
        this._limitation_help.explain('verjaehrung');
        this._help.set_visible(this._reminder_help.get_visible() || this._limitation_help.get_visible());
        this.openInvoices.fill(posten.map((p) => new BhForderungRow(p, () => this.remind(entity, p))));
        this._all_paid.set_visible(posten.length === 0);

        this.presumablyPaid.fill(
            vermutlichBezahlt.map((r) =>
                new BhAmountRow().fill({ title: r.nummer ?? r.rechnungId, subtitle: r.kunde }, eur(r.brutto)),
            ),
        );
        this._presumably_paid.set_visible(vermutlichBezahlt.length > 0);

        this.behaviour.fill(verhalten.map((v) => new BhTextRow(v.kunde, behaviourText(v))));
        this._no_behaviour.set_visible(verhalten.length === 0);
    }

    /** One row for every age; it unfolds into the sum of each customer. */
    private ageRows({ alter }: ForderungenUebersicht): Gtk.Widget[] {
        return alterKlassen().flatMap(({ key, label }) => {
            const klasse = alter.klassen.find((k) => k.key === key);
            if (!klasse) return [];
            const { anzahl, summe } = klasse;
            const row = new BhAmountExpanderRow(
                { title: label, subtitle: anzahl ? invoiceCount(anzahl) : _('none') },
                eur(summe),
                ...(key === 'ueber_90' && summe > 0 ? (['error'] as const) : []),
            );
            row.set_enable_expansion(anzahl > 0);
            for (const { kunde, summen } of alter.kunden)
                if (summen[key]) row.add_row(new BhAmountRow().fill({ title: kunde }, eur(summen[key])));
            return [row];
        });
    }

    private remind(entity: AppEntity, p: OffenerPosten): void {
        const dialog = new BhMahnungDialog();
        dialog.onChanged = () => this.reload(entity, this.year);
        dialog.openOver(this, entity, p);
    }
}

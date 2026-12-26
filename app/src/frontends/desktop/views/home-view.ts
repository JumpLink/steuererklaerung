/**
 * The overview — the native counterpart of the web `bh-home-view`, from the same HomeModel
 * (presenters/home.ts). Reads only; the charts share their geometry with the web ones.
 */

import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';
import Adw from '@girs/adw-1';
import Template from './home-view.blp?template';

import { reads } from '../read/index.ts';
import { loadCapabilities, loadOutgoingInvoices } from '../../../core/presenters/rechnungen.ts';
import '../widgets/chart.ts';
import type { BhChart } from '../widgets/chart.ts';
import { clearChildren, GroupRows, loadIntoStack, LoadToken } from './util.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { overviewSections, type OverviewSection } from '../widgets/phone-rules.ts';
import { BhRechnungDetailDialog } from './rechnung-detail-dialog.ts';
import { BhHerleitungDialog } from './herleitung-dialog.ts';
import { errorDialog } from './dialogs.ts';
import { runHinweisHandlung } from './hinweis-handlung.ts';
import { navigateTo } from '../nav.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import type { AppEntity } from '../entities.ts';
import type { HomeModel, HomeTask } from '../../../core/elster/home.ts';
import type { FreiErgebnis, FreiVerfuegbarModel } from '../../../core/elster/frei-verfuegbar.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { BhAufgabeRow, type AufgabeWeg } from './aufgabe-row.ts';
import { BhKategorieZeile } from './kategorie-zeile.ts';
import { BhKontostandZeile } from './kontostand-zeile.ts';
import type { Kpi } from './kpi-inhalt.ts';
import { BhKpiKarte } from './kpi-karte.ts';
import { BhKpiKnopf } from './kpi-knopf.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';

const ACCENT = '#3584e4';
const EXPENSE = '#c25d52';
const PROFIT = '#26a269';

export class BhHomeView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _content_box: Gtk.Box;
    declare private _kpis: BhKpiReihe;
    declare private _frei: BhKpiReihe;
    declare private _tasks: Adw.PreferencesGroup;
    declare private _bars: Gtk.Box;
    declare private _income_legend: Gtk.Label;
    declare private _expense_legend: Gtk.Label;
    declare private _months: BhChart;
    declare private _split: Gtk.FlowBox;
    declare private _categories: Gtk.Box;
    declare private _no_categories: Gtk.Label;
    declare private _liquidity: Gtk.Label;
    declare private _balance_line: BhChart;
    declare private _accounts: Gtk.Box;
    private readonly tasks: GroupRows;
    private readonly token = new LoadToken();
    private entity: AppEntity | null = null;
    private year = 0;
    /**
     * Told about every model this view loads. The window turns its `counts` into the sidebar badges,
     * so the badge and the "Up next" task it summarises come from one load, not two.
     */
    onModel: ((model: HomeModel, entity: AppEntity, year: number) => void) | null = null;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhHomeView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'content_box',
                    'kpis',
                    'frei',
                    'tasks',
                    'bars',
                    'income_legend',
                    'expense_legend',
                    'months',
                    'split',
                    'categories',
                    'no_categories',
                    'liquidity',
                    'balance_line',
                    'accounts',
                ],
            },
            this,
        );
    }

    constructor() {
        super();
        this.tasks = new GroupRows(this._tasks);
        for (const [legend, color] of [
            [this._income_legend, ACCENT],
            [this._expense_legend, EXPENSE],
        ] as const)
            legend.set_markup(`<span foreground="${color}">●</span> ${legend.get_label()}`);
        onNarrow(this, (narrow) => this.layoutSections(narrow));
    }

    /** Put the blocks into the order the current width wants. */
    private layoutSections(narrow: boolean): void {
        const sections: Record<OverviewSection, Gtk.Widget> = {
            kpis: this._kpis,
            frei: this._frei,
            tasks: this._tasks,
            bars: this._bars,
            split: this._split,
        };
        let before: Gtk.Widget | null = null;
        for (const id of overviewSections(narrow, true)) {
            this._content_box.reorder_child_after(sections[id], before);
            before = sections[id];
        }
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not load the overview'),
            load: () =>
                Promise.all([
                    reads.home(entity, year),
                    // Fail-soft: a broken Frei-verfügbar load shows its reason in the cards, not an error page.
                    reads
                        .freiVerfuegbar(entity, year)
                        .catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))),
                ]),
            fill: ([m, frei]) => {
                this.fill(m, frei);
                this.onModel?.(m, entity, year);
            },
        });
    }

    private fill(m: HomeModel, frei: FreiVerfuegbarModel | Error): void {
        this._kpis.fill(this.figures(m));
        this._frei.setCards(this.freiCards(frei), 2);

        this.tasks.clear();
        for (const task of m.tasks) this.tasks.add(new BhAufgabeRow(task, this.wayTo(task)));
        this._tasks.set_visible(m.tasks.length > 0);

        this._months.setData({
            type: 'bars',
            labels: m.monthly.labels,
            series: [
                { values: m.monthly.income, color: ACCENT },
                { values: m.monthly.expense, color: EXPENSE },
            ],
        });

        clearChildren(this._categories);
        const largest = m.categories[0]?.amount || 1;
        for (const c of m.categories) this._categories.append(new BhKategorieZeile(c.name, c.amount, largest));
        this._categories.set_visible(m.categories.length > 0);
        this._no_categories.set_visible(m.categories.length === 0);

        this._liquidity.set_label(eur(m.liquidity.now));
        this._balance_line.setData({ type: 'area', values: m.liquidity.series, color: ACCENT });
        clearChildren(this._accounts);
        for (const a of m.liquidity.accounts) this._accounts.append(new BhKontostandZeile(a.name, a.balance));
        this._accounts.set_visible(m.liquidity.accounts.length > 0);
    }

    private figures({ year, kpis, profitSparkline }: HomeModel): Kpi[] {
        const { profit, income, expense, tax } = kpis;
        const net = fmt(_('net {year}'), { year });
        const figures: Kpi[] = [
            {
                label: fmt(_('Profit {year}'), { year }),
                value: eur(profit),
                accent: profit >= 0 ? 'success' : 'error',
                sub: _('Income − expenses'),
                spark: { values: profitSparkline, color: profit >= 0 ? PROFIT : EXPENSE },
                help: 'gewinn',
            },
            { label: _('Income'), value: eur(income), sub: net },
            { label: _('Expenses'), value: eur(expense), sub: net },
        ];
        if (tax)
            figures.push({
                label: fmt(_('Tax forecast {year}'), { year }),
                value: eur(Math.abs(tax.total)),
                accent: tax.total >= 0 ? 'error' : 'success',
                sub: tax.total >= 0 ? _('expected additional payment') : _('expected refund'),
                help: 'ust-zahllast',
            });
        return figures;
    }

    /** What is free to spend and what to put aside for taxes; each opens its derivation. */
    private freiCards(frei: FreiVerfuegbarModel | Error): Gtk.Widget[] {
        const title = _('Free to spend');
        if (frei instanceof Error)
            return [
                new BhKpiKarte({
                    label: title,
                    value: _('not computable'),
                    sub: frei.message,
                    help: 'frei-verfuegbar',
                }),
            ];
        const f = frei.freiVerfuegbar;
        const cards = [
            this.freiCard(f, {
                label: title,
                value: f.betrag == null ? _('not computable') : eur(f.betrag),
                sub: f.vollstaendig
                    ? fmt(_('As of {date} · a calculation, not advice'), { date: deDate(frei.stichtag) })
                    : _('incomplete — see derivation'),
                help: 'frei-verfuegbar',
            }),
        ];
        if (!this.entity?.capabilities.taxForecast) return cards;
        const r = frei.steuerruecklage;
        cards.push(
            this.freiCard(r, {
                label: fmt(_('Tax reserve {year} (estimate)'), { year: r.jahr }),
                value: r.betrag == null ? _('not computable') : eur(Math.abs(r.betrag)),
                accent: r.erstattung ? 'success' : undefined,
                sub: r.erstattung
                    ? _('expected refund')
                    : r.vollstaendig
                      ? _('ESt + GewSt − prepayments')
                      : _('incomplete — see derivation'),
                help: 'steuerruecklage',
            }),
        );
        return cards;
    }

    private freiCard(ergebnis: FreiErgebnis, kpi: Kpi): BhKpiKnopf {
        return new BhKpiKnopf(kpi, fmt(_('Derivation: {label}'), { label: kpi.label }), () =>
            new BhHerleitungDialog().openErgebnis(this, ergebnis),
        );
    }

    /** Where a task leads; null for one that only informs. */
    private wayTo({ kind, ref, handlung }: HomeTask): AufgabeWeg | null {
        const { entity, year } = this;
        switch (kind) {
            case 'doppelzahlung':
                return ref ? { run: () => void this.openInvoice(ref) } : null;
            case 'zu-pruefen':
            // Open refunds stand in the same queue, with their yes and no.
            case 'erstattungen':
                return {
                    tooltip: _('Open “To review”'),
                    run: () => navigateTo(this, 'transactions', 'zu-pruefen'),
                };
            case 'forderungen':
                return {
                    tooltip: _('Open receivables'),
                    run: () => navigateTo(this, 'rechnungen', 'forderungen'),
                };
            case 'laufende-kosten':
                return {
                    tooltip: _('Open recurring costs'),
                    run: () => navigateTo(this, 'transactions', 'laufende-kosten'),
                };
            case 'hinweis': {
                if (!ref || !handlung || !entity) return null;
                const context = { entity, year, onChanged: () => this.reload(entity, year) };
                return { tooltip: handlung.label, run: () => runHinweisHandlung(this, context, ref, handlung) };
            }
            default:
                return null;
        }
    }

    /** Open the detail dialog of the invoice a "Als Nächstes" task refers to; reload the view after a decision. */
    private async openInvoice(invoiceId: string): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        try {
            const invoice = (await loadOutgoingInvoices(entity.id)).find((i) => i.id === invoiceId);
            if (!invoice) throw new Error(_('The invoice was not found.'));
            const dialog = new BhRechnungDetailDialog();
            dialog.onChanged = () => this.reload(entity, this.year);
            dialog.openOver(this, entity, invoice, loadCapabilities(entity.id));
        } catch (err) {
            await errorDialog(this, _('Could not load the invoice'), errorText(err));
        }
    }
}

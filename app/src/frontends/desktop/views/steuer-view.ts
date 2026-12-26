/**
 * <BhSteuerView> — the profit statement of the year: the four headline figures, a note about bookings
 * nothing classified, income and expenses by category, the key figures of the form, and the yearly VAT,
 * trade tax and partnership returns made from the same figures.
 *
 * Every figure opens what it is made of. The EÜR is required; an Einzelunternehmer has no Feststellung
 * and not everybody a trade, so those groups can be missing.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { EuerTotalId, FigureKind, FigureRef } from '../../../core/actions/elster/explain.ts';
import type { FeststellungReport } from '../../../core/actions/elster/feststellung.ts';
import type { GewstReport } from '../../../core/actions/elster/gewst.ts';
import type { EuerCategoryTotal } from '../../../core/elster/euer-aggregate.ts';
import { UNKLASSIFIZIERT } from '../../../core/elster/euer-classify.ts';
import type { UsteAggregate } from '../../../core/elster/uste-aggregate.ts';
import { eur, pct } from '../../../core/lib/format.ts';
import {
    type EuerData,
    loadEuerPdf,
    loadFeststellungPdf,
    loadGewstPdf,
    loadUstePdf,
} from '../../../core/presenters/steuer.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, _n, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import type { SteuerData } from '../read/protocol.ts';
import type { ViewAction } from '../view.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import { BhAmountNextRow } from './amount-next-row.ts';
import { BhAmountRow } from './amount-row.ts';
import { errorDialog } from './dialogs.ts';
import { BhHerleitungDialog } from './herleitung-dialog.ts';
import Template from './steuer-view.blp?template';
import { GroupRows, LoadToken, loadIntoStack, saveFileViaDialog } from './util.ts';

/** Reads one report as a PDF. */
type PdfLoader = (
    session: ReturnType<typeof appSession>,
    entity: AppEntity,
    year: number,
) => Promise<{ filename: string; bytes: Uint8Array }>;

export class BhSteuerView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _unclassified_banner: Adw.Banner;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _euer_pdf: Gtk.Button;
    declare private _income_total: BhAmountRow;
    declare private _expense_total: BhAmountRow;
    declare private _profit: BhAmountRow;
    declare private _vat_payable: BhAmountRow;
    declare private _income_group: Adw.PreferencesGroup;
    declare private _income_sum: BhAmountRow;
    declare private _expense_group: Adw.PreferencesGroup;
    declare private _expense_sum: BhAmountRow;
    declare private _kennzahlen: Adw.ExpanderRow;
    declare private _uste_group: Adw.PreferencesGroup;
    declare private _uste_payable: BhAmountRow;
    declare private _uste_prepaid: BhAmountRow;
    declare private _uste_closing: BhAmountRow;
    declare private _uste_reverse: BhAmountRow;
    declare private _gewst_group: Adw.PreferencesGroup;
    declare private _gewst_income: BhAmountRow;
    declare private _gewst_base: BhAmountRow;
    declare private _gewst_below: Adw.ActionRow;
    declare private _fest_group: Adw.PreferencesGroup;
    declare private _fest_total: BhAmountRow;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuerView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'unclassified_banner',
                    'summary_group',
                    'euer_pdf',
                    'income_total',
                    'expense_total',
                    'profit',
                    'vat_payable',
                    'income_group',
                    'income_sum',
                    'expense_group',
                    'expense_sum',
                    'kennzahlen',
                    'uste_group',
                    'uste_payable',
                    'uste_prepaid',
                    'uste_closing',
                    'uste_reverse',
                    'gewst_group',
                    'gewst_income',
                    'gewst_base',
                    'gewst_below',
                    'fest_group',
                    'fest_total',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly income: GroupRows;
    private readonly expense: GroupRows;
    private readonly figures: GroupRows;
    private readonly partners: GroupRows;
    private currentEntity: AppEntity | null = null;
    private currentYear = 0;

    constructor() {
        super();
        this.income = new GroupRows(this._income_group, [this._income_sum]);
        this.expense = new GroupRows(this._expense_group, [this._expense_sum]);
        this.figures = new GroupRows(this._kennzahlen);
        this.partners = new GroupRows(this._fest_group);
        // On a phone it is in the header bar, see headerActions().
        hideOnPhone(this._euer_pdf);
    }

    headerActions(): ViewAction[] {
        return [
            {
                label: _('Save the check sheet as a PDF'),
                iconName: 'document-save-symbolic',
                run: () => this._onEuerPdf(),
            },
        ];
    }

    reload(entity: AppEntity, year: number): void {
        this.currentEntity = entity;
        this.currentYear = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('The EÜR could not be calculated'),
            load: () => reads.steuer(entity, year),
            fill: (data) => this.fill(data, year),
        });
    }

    private fill(data: SteuerData, year: number): void {
        const { euer, uste, gewst, fest } = data;
        const { totals, income, expenses, coverage } = euer.aggregate;
        this.fillSummary(totals, year);
        this.fillBanner(coverage.unclassified.length);
        this.income.fill(income.map((cat) => this.categoryRow(cat, 'income', year)));
        this._income_sum.fill({}, eur(totals.incomeNet), 'heading');
        this.expense.fill(expenses.map((cat) => this.categoryRow(cat, 'expense', year)));
        this._expense_sum.fill({}, eur(totals.expenseNet), 'heading');
        this.figures.fill(
            euer.kennzahlen.map((k) => new BhAmountRow().fill({ title: `Kz ${k.kz} · ${k.label}` }, eur(k.amount))),
        );
        this.fillUste(uste);
        this.fillGewst(gewst);
        this.fillFeststellung(fest);
        if (process.env.STEUER_APP_DEBUG) {
            console.error(
                `[app] Steuer ${year} ok: EÜR ${income.length}+${expenses.length} Kat, ` +
                    `USt-Jahr ${uste ? '✓' : '–'}, GewSt ${gewst ? '✓' : '–'}, Feststellung ${fest ? '✓' : '–'}, ` +
                    `${coverage.unclassified.length} unklassifiziert`,
            );
        }
    }

    private fillSummary(t: EuerData['aggregate']['totals'], year: number): void {
        this._summary_group.set_title(fmt(_('Anlage EÜR {year}'), { year }));
        this._income_total.fill({}, eur(t.incomeNet));
        this._expense_total.fill({}, eur(t.expenseNet));
        this._profit.fill({}, eur(t.profit), t.profit >= 0 ? 'success' : 'error', 'heading');
        this._vat_payable.fill({}, eur(t.vatPayable));
    }

    private _onIncomeTotal(): void {
        this.openTotal('betriebseinnahmen');
    }

    private _onExpenseTotal(): void {
        this.openTotal('betriebsausgaben');
    }

    private _onProfit(): void {
        this.openTotal('gewinn');
    }

    private _onVatPayable(): void {
        this.openTotal('ust-zahllast');
    }

    private openTotal(id: EuerTotalId): void {
        this.openHerleitung({ domain: 'euer', year: this.currentYear, kind: 'total', id });
    }

    /** Show what a figure is made of. */
    private openHerleitung(ref: FigureRef): void {
        const entity = this.currentEntity;
        if (!entity) return;
        new BhHerleitungDialog().openOver(this, entity, this.currentYear, ref);
    }

    private fillBanner(n: number): void {
        this._unclassified_banner.set_revealed(n > 0);
        if (n === 0) return;
        this._unclassified_banner.set_title(
            fmt(_n('{n} booking is unclassified — please check', '{n} bookings are unclassified — please check', n), {
                n,
            }),
        );
    }

    private categoryRow(cat: EuerCategoryTotal, kind: FigureKind, year: number): BhAmountNextRow {
        // "Unclassified" is an id that is compared and stored, so only what is shown is translated. It has
        // no line in the form, and the aggregate repeats the category there.
        const label = cat.category === UNKLASSIFIZIERT ? _('(unclassified)') : cat.category;
        const bucket = cat.bucket === UNKLASSIFIZIERT ? label : cat.bucket;
        return new BhAmountNextRow({
            title: bucket || label,
            subtitle: `${label} · ${fmt(_n('{n} booking', '{n} bookings', cat.count), { n: cat.count })}`,
            amount: eur(cat.net),
            // The category is the exact id of the line, so each row opens precisely its own bookings.
            open: () => this.openHerleitung({ domain: 'euer', year, kind, id: cat.category }),
        });
    }

    private fillUste(u: UsteAggregate | null): void {
        this._uste_group.set_visible(u != null);
        if (!u) return;
        const { closingBalance: closing, reverseCharge } = u;
        this._uste_group.set_title(fmt(_('Annual VAT return {year}'), { year: u.year }));
        this._uste_payable.fill({}, eur(u.vatPayable));
        this._uste_prepaid.fill({}, eur(u.prepaidVat));
        if (closing < 0) this._uste_closing.fill({ title: _('Refund') }, eur(-closing), 'success', 'heading');
        else this._uste_closing.fill({ title: _('Final payment') }, eur(closing), 'heading');
        this._uste_reverse.set_visible(Boolean(reverseCharge && reverseCharge.count > 0));
        this._uste_reverse.fill({}, eur((reverseCharge?.abs1Tax ?? 0) + (reverseCharge?.abs2Tax ?? 0)));
    }

    private fillGewst(r: GewstReport | null): void {
        this._gewst_group.set_visible(r != null);
        if (!r) return;
        const { gewerbeertragRounded, messbetrag } = r.result;
        this._gewst_income.fill({}, eur(gewerbeertragRounded));
        this._gewst_base.fill({}, eur(messbetrag), 'heading');
        this._gewst_below.set_visible(messbetrag === 0);
    }

    private fillFeststellung(r: FeststellungReport | null): void {
        this._fest_group.set_visible(r != null);
        if (!r) return;
        const { einkuenfteGesamt, allocations } = r.result;
        this._fest_total.fill({}, eur(einkuenfteGesamt), 'heading');
        this.partners.fill(
            allocations.map(({ gesellschafter: g, gesamtAnteil }) =>
                new BhAmountRow().fill(
                    { title: g.name, subtitle: `${pct(g.quote)} · IdNr ${g.steuerId}` },
                    eur(gesamtAnteil),
                ),
            ),
        );
    }

    private _onEuerPdf(): void {
        void this.exportPdf(loadEuerPdf, _('EÜR check sheet'));
    }

    private _onUstePdf(): void {
        void this.exportPdf(loadUstePdf, _('VAT check sheet'));
    }

    private _onGewstPdf(): void {
        void this.exportPdf(loadGewstPdf, _('GewSt check sheet'));
    }

    private _onFestPdf(): void {
        void this.exportPdf(loadFeststellungPdf, _('Feststellung check sheet'));
    }

    private async exportPdf(loadPdf: PdfLoader, title: string): Promise<void> {
        const entity = this.currentEntity;
        if (!entity) return;
        try {
            const { filename, bytes } = await loadPdf(appSession(), entity, this.currentYear);
            saveFileViaDialog(this, filename, bytes, title);
        } catch (err) {
            await errorDialog(this, _('PDF not available'), errorText(err));
        }
    }
}

/**
 * <BhSteuerkontoView> — what really went to the tax office and came back over this entity's accounts:
 * the sums, a note about money that only moved to the tax sub-account, and one row per kind of tax that
 * unfolds into its bookings.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import { loadSteuerkonto, type SteuerkontoReport } from '../../../core/presenters/steuer.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { _, _n, fmt } from '../i18n.ts';
import { BhAmountExpanderRow } from './amount-expander-row.ts';
import { BhAmountRow } from './amount-row.ts';
import Template from './steuerkonto-view.blp?template';
import { GroupRows, LoadToken, loadIntoStack } from './util.ts';

type Group = SteuerkontoReport['groups'][number];

export class BhSteuerkontoView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _reserve_banner: Adw.Banner;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _paid: BhAmountRow;
    declare private _refunded: BhAmountRow;
    declare private _net: BhAmountRow;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _nothing: Adw.ActionRow;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuerkontoView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'reserve_banner',
                    'summary_group',
                    'paid',
                    'refunded',
                    'net',
                    'list_group',
                    'nothing',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly list: GroupRows;

    constructor() {
        super();
        this.list = new GroupRows(this._list_group);
    }

    reload(entity: AppEntity, year: number): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Tax payments could not be loaded'),
            load: () => loadSteuerkonto(appSession(), entity, year),
            fill: (report) => this.fill(report),
        });
    }

    private fill(r: SteuerkontoReport): void {
        this.fillBanner(r);
        this.fillSummary(r);
        this.fillGroups(r);
        if (process.env.STEUER_APP_DEBUG) {
            const posten = r.groups.reduce((s, g) => s + g.items.length, 0);
            console.error(`[app] Steuerkonto ${r.year} ok: ${r.groups.length} Gruppen, ${posten} Posten`);
        }
    }

    private fillBanner({ internalReserve: { count: n, out } }: SteuerkontoReport): void {
        this._reserve_banner.set_revealed(n > 0);
        if (n === 0) return;
        this._reserve_banner.set_title(
            fmt(
                _n(
                    '{n} internal transfer to the tax sub-account · {amount}',
                    '{n} internal transfers to the tax sub-account · {amount}',
                    n,
                ),
                { n, amount: eur(out) },
            ),
        );
    }

    private fillSummary({ year, groups }: SteuerkontoReport): void {
        const sum = (of: (g: Group) => number): number => groups.reduce((total, g) => total + of(g), 0);
        const net = sum((g) => g.netto);
        this._summary_group.set_title(fmt(_('Tax payments {year}'), { year }));
        this._paid.fill({}, eur(sum((g) => g.gezahlt)));
        this._refunded.fill({}, eur(sum((g) => g.erstattet)));
        this._net.fill({}, eur(net), net >= 0 ? 'success' : 'error', 'heading');
    }

    private fillGroups(r: SteuerkontoReport): void {
        this._nothing.set_visible(r.groups.length === 0);
        this.list.fill(r.groups.map((g) => this.groupRow(g, r.entities[g.entity] ?? g.entity)));
    }

    private groupRow(g: Group, entity: string): BhAmountExpanderRow {
        const facts = [
            entity,
            fmt(_n('{n} booking', '{n} bookings', g.items.length), { n: g.items.length }),
            fmt(_('paid {amount}'), { amount: eur(g.gezahlt) }),
            fmt(_('refunded {amount}'), { amount: eur(g.erstattet) }),
        ];
        const row = new BhAmountExpanderRow(
            { title: g.art, subtitle: facts.join(' · ') },
            eur(g.netto),
            g.netto >= 0 ? 'success' : 'error',
            'heading',
        );
        for (const it of g.items) {
            const when = [deDate(it.bookingDate)];
            if (it.bezugsjahr) when.push(fmt(_('reference {year}'), { year: it.bezugsjahr }));
            row.add_row(
                new BhAmountRow().fill(
                    { title: it.counterparty?.trim() || it.purpose?.trim() || g.art, subtitle: when.join('  ·  ') },
                    eur(it.amount),
                    it.amount < 0 ? 'error' : 'success',
                ),
            );
        }
        return row;
    }
}

/**
 * <BhAuswertungenView> — the Auswertungen view: the figures of the year, the monthly BWA and the hints,
 * on one screen. BWA and hints come from the SAME EÜR aggregate, loaded once (see core/presenters/auswertungen.ts).
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './auswertungen-view.blp?template';
import type { BwaResult } from '../../../core/elster/bwa.ts';
import type { AuswertungenData } from '../../../core/presenters/auswertungen.ts';
import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import { reads } from '../read/index.ts';
import type { AppEntity } from '../entities.ts';
import { eur } from '../../../core/lib/format.ts';
import { LongList } from './long-list.ts';
import { LoadToken, applyScrollHook, loadIntoStack } from './util.ts';
import './bwa-matrix.ts';
import type { BhBwaMatrix } from './bwa-matrix.ts';
import { BhHinweisKarte } from './hinweis-karte.ts';
import type { Kpi } from './kpi-inhalt.ts';
import './kpi-reihe.ts';
import type { BhKpiReihe } from './kpi-reihe.ts';
import { _, fmt } from '../i18n.ts';

/** The most urgent hints stand first. */
const ORDER: Record<YearHinweis['level'], number> = { warnung: 0, tipp: 1, info: 2 };

/** German in both languages, like the rows of the BWA right below: these are its own names (core/elster/bwa.ts). */
function figures({ year, totals }: BwaResult): Kpi[] {
    return [
        {
            label: 'Gesamtleistung',
            value: eur(totals.gesamtleistung),
            sub: `BWA ${year}`,
            help: 'gesamtleistung',
        },
        { label: 'Rohertrag', value: eur(totals.rohertrag), help: 'rohertrag' },
        { label: 'Summe Betriebskosten', value: eur(totals.betriebskosten) },
        {
            label: 'Betriebsergebnis',
            value: eur(totals.betriebsergebnis),
            accent: totals.betriebsergebnis >= 0 ? 'success' : 'error',
            help: 'betriebsergebnis',
        },
    ];
}

export class BhAuswertungenView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _kpis: BhKpiReihe;
    declare private _matrix: BhBwaMatrix;
    declare private _hints: Gtk.FlowBox;
    declare private _no_hints: Gtk.FlowBox;
    declare private _no_hints_text: Gtk.Label;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAuswertungenView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'scroller',
                    'kpis',
                    'matrix',
                    'hints',
                    'no_hints',
                    'no_hints_text',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly cards = new LongList();

    reload(entity: AppEntity, year: number): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('The reports could not be calculated'),
            load: () => reads.auswertungen(entity, year),
            fill: (data) => this.fill(entity, year, data),
        });
    }

    private fill(entity: AppEntity, year: number, { bwa, hinweise }: AuswertungenData): void {
        this._kpis.fill(figures(bwa));
        this._matrix.fill(bwa);

        this._hints.remove_all();
        const context = { entity, year, onChanged: () => this.reload(entity, year) };
        this.cards.fill(
            [...hinweise].sort((a, b) => ORDER[a.level] - ORDER[b.level]),
            (h) => new BhHinweisKarte(h, this, context),
            (cards) => cards.forEach((card) => this._hints.append(card)),
        );
        this._hints.set_visible(hinweise.length > 0);
        this._no_hints.set_visible(hinweise.length === 0);
        this._no_hints_text.set_label(fmt(_('No hints for {year}'), { year }));

        applyScrollHook(this._scroller);
        if (process.env.STEUER_APP_DEBUG)
            console.error(
                `[app] Auswertungen ${bwa.year} ok: ${bwa.lines.length} BWA-Zeilen, ${hinweise.length} Hinweise`,
            );
    }
}

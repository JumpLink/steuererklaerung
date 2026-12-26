/**
 * <BhSteuerView> — the Steuer/EÜR view.
 *
 * Mirrors the EÜR card of the web "Steuer" view (bh-tax-view): the four headline figures
 * (Betriebseinnahmen · Betriebsausgaben · Gewinn · USt-Zahllast), an "unclassified" banner, the
 * per-category Einnahmen/Ausgaben breakdown, and the Anlage-EÜR Kennzahlen (in an expander).
 *
 * The EÜR is computed by the same action the web server calls (see presenters/steuer.ts). That call is
 * async and fetches Paperless docs, so this view loads with a spinner (via loadIntoStack) and drops
 * a stale result if the entity/year changes mid-fetch. Only entities with an ELSTER config reach
 * this view (the nav filters it out otherwise).
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './steuer-view.blp?template';
import {
    loadEuerPdf,
    loadUstePdf,
    loadGewstPdf,
    loadFeststellungPdf,
    type EuerData,
} from '../../../core/presenters/steuer.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import type { SteuerData } from '../read/protocol.ts';
import type { EuerCategoryTotal } from '../../../core/elster/euer-aggregate.ts';
import { UNKLASSIFIZIERT } from '../../../core/elster/euer-classify.ts';
import type { EuerTotalId, FigureKind, FigureRef } from '../../../core/actions/elster/explain.ts';
import type { UsteAggregate } from '../../../core/elster/uste-aggregate.ts';
import type { GewstReport } from '../../../core/actions/elster/gewst.ts';
import type { FeststellungReport } from '../../../core/actions/elster/feststellung.ts';
import type { AppEntity } from '../entities.ts';
import { eur, pct } from '../../../core/lib/format.ts';

/** One report → its PDF loader + save-toast label (for the shared exportPdf). */
type PdfLoader = (entity: AppEntity, year: number) => Promise<{ filename: string; bytes: Uint8Array }>;
import { GroupRows, LoadToken, amountLabel, loadIntoStack, markup, saveFileViaDialog } from './util.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import type { ViewAction } from '../view.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { errorDialog } from './dialogs.ts';
import { BhHerleitungDialog } from './herleitung-dialog.ts';

export class BhSteuerView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _unclassified_banner: Adw.Banner;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _income_group: Adw.PreferencesGroup;
    declare private _expense_group: Adw.PreferencesGroup;
    declare private _kennzahlen_group: Adw.PreferencesGroup;
    declare private _uste_group: Adw.PreferencesGroup;
    declare private _gewst_group: Adw.PreferencesGroup;
    declare private _fest_group: Adw.PreferencesGroup;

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
                    'income_group',
                    'expense_group',
                    'kennzahlen_group',
                    'uste_group',
                    'gewst_group',
                    'fest_group',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly summary: GroupRows;
    private readonly income: GroupRows;
    private readonly expense: GroupRows;
    private readonly kennzahlen: GroupRows;
    private readonly uste: GroupRows;
    private readonly gewst: GroupRows;
    private readonly fest: GroupRows;
    private readonly pdfButton: Gtk.Button;
    private readonly ustePdfButton: Gtk.Button;
    private readonly gewstPdfButton: Gtk.Button;
    private readonly festPdfButton: Gtk.Button;
    private currentEntity: AppEntity | null = null;
    private currentYear = 0;

    constructor() {
        super();
        this.summary = new GroupRows(this._summary_group);
        this.income = new GroupRows(this._income_group);
        this.expense = new GroupRows(this._expense_group);
        this.kennzahlen = new GroupRows(this._kennzahlen_group);
        this.uste = new GroupRows(this._uste_group);
        this.gewst = new GroupRows(this._gewst_group);
        this.fest = new GroupRows(this._fest_group);

        // A "Check PDF" save button in each report group's header — renders the same
        // datasheet the CLI (`--pdf`) and web (`/api/<kind>/pdf`) produce, then Save-As. Disabled
        // until the report has loaded.
        this.pdfButton = this.makePdfButton(this._summary_group, () =>
            this.exportPdf((e, y) => loadEuerPdf(appSession(), e, y), _('EÜR check sheet')),
        );
        this.ustePdfButton = this.makePdfButton(this._uste_group, () =>
            this.exportPdf((e, y) => loadUstePdf(appSession(), e, y), _('VAT check sheet')),
        );
        this.gewstPdfButton = this.makePdfButton(this._gewst_group, () =>
            this.exportPdf((e, y) => loadGewstPdf(appSession(), e, y), _('GewSt check sheet')),
        );
        this.festPdfButton = this.makePdfButton(this._fest_group, () =>
            this.exportPdf((e, y) => loadFeststellungPdf(appSession(), e, y), _('Feststellung check sheet')),
        );
        // On a phone the EÜR button leaves the group header (28 px icon squeezed between title and
        // edge) and lives in the window's header bar instead — see headerActions().
        hideOnPhone(this.pdfButton);
    }

    /** The EÜR "Check PDF" goes into the header bar on a phone (see makePdfButton). */
    headerActions(): ViewAction[] {
        return [
            {
                label: _('Save the check sheet as a PDF'),
                iconName: 'document-save-symbolic',
                run: () => this.exportPdf((e, y) => loadEuerPdf(appSession(), e, y), _('EÜR check sheet')),
            },
        ];
    }

    /** Create a disabled flat save button, wire its click, and set it as a group's header suffix. */
    private makePdfButton(group: Adw.PreferencesGroup, onClick: () => void): Gtk.Button {
        const btn = new Gtk.Button({
            iconName: 'document-save-symbolic',
            tooltipText: _('Save the check sheet as a PDF'),
            cssClasses: ['flat'],
            valign: Gtk.Align.CENTER,
            sensitive: false,
        });
        btn.connect('clicked', onClick);
        group.set_header_suffix(btn);
        return btn;
    }

    reload(entity: AppEntity, year: number): void {
        this.currentEntity = entity;
        this.currentYear = year;
        for (const b of [this.pdfButton, this.ustePdfButton, this.gewstPdfButton, this.festPdfButton]) {
            b.set_sensitive(false);
        }
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('The EÜR could not be calculated'),
            // The EÜR is required; the annual USt/GewSt/Feststellung derive from the SAME cached
            // aggregate (one Paperless fetch) and are optional — an Einzelunternehmer has no
            // Feststellung, a services entity may lack a Gewerbe block, so those resolve to null.
            load: () => reads.steuer(entity, year),
            fill: (data) => this.fill(data, year),
        });
    }

    private fill(data: SteuerData, year: number): void {
        const { euer, uste, gewst, fest } = data;
        this.pdfButton.set_sensitive(true);
        const t = euer.aggregate.totals;
        this.fillSummary(t, year);
        this.fillBanner(euer.aggregate.coverage.unclassified.length);
        this.fillCategories(this.income, euer.aggregate.income, t.incomeNet, _('Total income (net)'), 'income', year);
        this.fillCategories(
            this.expense,
            euer.aggregate.expenses,
            t.expenseNet,
            _('Total expenses (net)'),
            'expense',
            year,
        );
        this.fillKennzahlen(euer.kennzahlen);
        this.fillUste(uste);
        this.fillGewst(gewst);
        this.fillFeststellung(fest);
        if (process.env.STEUER_APP_DEBUG) {
            const a = euer.aggregate;
            console.error(
                `[app] Steuer ${year} ok: EÜR ${a.income.length}+${a.expenses.length} Kat, ` +
                    `USt-Jahr ${uste ? '✓' : '–'}, GewSt ${gewst ? '✓' : '–'}, Feststellung ${fest ? '✓' : '–'}, ` +
                    `${a.coverage.unclassified.length} unklassifiziert`,
            );
        }
    }

    private fillSummary(t: EuerData['aggregate']['totals'], year: number): void {
        this.summary.clear();
        this._summary_group.set_title(fmt(_('Anlage EÜR {year}'), { year }));
        this._summary_group.set_description(_('Profit determination under §4 (3) EStG'));

        // Each headline figure drills into its Herleitung (S1): a total ref → child terms + bookings.
        const add = (title: string, label: Gtk.Label, id: EuerTotalId) => {
            const row = new Adw.ActionRow({ title });
            row.add_suffix(label);
            this.makeDrillable(row, { domain: 'euer', year, kind: 'total', id });
            this.summary.add(row);
        };
        add(_('Business income (net)'), amountLabel(eur(t.incomeNet)), 'betriebseinnahmen');
        add(_('Business expenses (net)'), amountLabel(eur(t.expenseNet)), 'betriebsausgaben');
        add(
            _('Profit'),
            amountLabel(eur(t.profit), { accent: t.profit >= 0 ? 'success' : 'error', heading: true }),
            'gewinn',
        );
        add(_('VAT payable'), amountLabel(eur(t.vatPayable)), 'ust-zahllast');
    }

    /** Make a figure row activatable: a "go-next" chevron + open its Herleitung drill-down on click. */
    private makeDrillable(row: Adw.ActionRow, ref: FigureRef): void {
        row.set_activatable(true);
        row.add_suffix(new Gtk.Image({ iconName: 'go-next-symbolic', cssClasses: ['dim-label'] }));
        row.connect('activated', () => this.openHerleitung(ref));
    }

    /** Present the Herleitung overlay for one figure, scoped to the current entity/year. */
    private openHerleitung(ref: FigureRef): void {
        const entity = this.currentEntity;
        if (!entity) return;
        new BhHerleitungDialog().open(this, entity, this.currentYear, ref);
    }

    private fillBanner(unclassified: number): void {
        if (unclassified > 0) {
            this._unclassified_banner.set_title(
                fmt(
                    _n(
                        '{n} booking is unclassified — please check',
                        '{n} bookings are unclassified — please check',
                        unclassified,
                    ),
                    { n: unclassified },
                ),
            );
            this._unclassified_banner.set_revealed(true);
        } else {
            this._unclassified_banner.set_revealed(false);
        }
    }

    private fillCategories(
        rows: GroupRows,
        cats: EuerCategoryTotal[],
        sumNet: number,
        sumLabel: string,
        kind: FigureKind,
        year: number,
    ): void {
        rows.clear();
        for (const cat of cats) {
            // The sentinel category is a compared and persisted id — translate only what is shown.
            const label = cat.category === UNKLASSIFIZIERT ? _('(unclassified)') : cat.category;
            // The sentinel has no EÜR bucket, so the aggregate repeats the category as the bucket —
            // which would put the raw id back in the title the label just replaced.
            const bucket = cat.bucket === UNKLASSIFIZIERT ? label : cat.bucket;
            const row = rows.add(
                new Adw.ActionRow({
                    title: markup(bucket || label),
                    subtitle: markup(
                        `${label} · ${fmt(_n('{n} booking', '{n} bookings', cat.count), { n: cat.count })}`,
                    ),
                }),
            );
            row.add_suffix(amountLabel(eur(cat.net)));
            // Drill into the category's bookings. The full category label is an exact-match id for the
            // resolver, so each row resolves to precisely its own line (see resolveEuerFigure).
            this.makeDrillable(row, { domain: 'euer', year, kind, id: cat.category });
        }
        const sum = rows.add(new Adw.ActionRow({ title: sumLabel }));
        sum.add_suffix(amountLabel(eur(sumNet), { heading: true }));
    }

    private fillKennzahlen(kennzahlen: EuerData['kennzahlen']): void {
        this.kennzahlen.clear();
        this._kennzahlen_group.set_title(_('Key figures'));

        const expander = this.kennzahlen.add(
            new Adw.ExpanderRow({
                title: _('Anlage EÜR key figures'),
                subtitle: _('best effort — check against the Anlage EÜR before filing'),
            }),
        );
        for (const k of kennzahlen) {
            const row = new Adw.ActionRow({ title: markup(`Kz ${k.kz} · ${k.label}`) });
            row.add_suffix(amountLabel(eur(k.amount)));
            expander.add_row(row);
        }
    }

    private fillUste(u: UsteAggregate | null): void {
        this.uste.clear();
        this._uste_group.set_visible(u != null);
        if (!u) return;
        this._uste_group.set_title(fmt(_('Annual VAT return {year}'), { year: u.year }));
        this.ustePdfButton.set_sensitive(true);
        const add = (title: string, label: Gtk.Label) => this.uste.add(new Adw.ActionRow({ title })).add_suffix(label);
        add(_('VAT payable (year)'), amountLabel(eur(u.vatPayable)));
        add(_('− prepayments filed'), amountLabel(eur(u.prepaidVat)));
        add(
            u.closingBalance >= 0 ? _('Final payment') : _('Refund'),
            // A refund (negative balance) reads green — same accent semantics as the USt-VA Zahllast.
            amountLabel(eur(Math.abs(u.closingBalance)), {
                heading: true,
                accent: u.closingBalance < 0 ? 'success' : undefined,
            }),
        );
        if (u.reverseCharge && u.reverseCharge.count > 0) {
            add(
                _('§13b VAT owed (neutral for the payable)'),
                amountLabel(eur(u.reverseCharge.abs1Tax + u.reverseCharge.abs2Tax)),
            );
        }
    }

    private fillGewst(r: GewstReport | null): void {
        this.gewst.clear();
        this._gewst_group.set_visible(r != null);
        if (!r) return;
        this._gewst_group.set_title(_('Gewerbesteuer (GewSt 1 A)'));
        this.gewstPdfButton.set_sensitive(true);
        const g = r.result;
        const add = (title: string, label: Gtk.Label) => this.gewst.add(new Adw.ActionRow({ title })).add_suffix(label);
        add(_('Trade income (rounded down)'), amountLabel(eur(g.gewerbeertragRounded)));
        add(_('Tax base amount'), amountLabel(eur(g.messbetrag), { heading: true }));
        if (g.messbetrag === 0) {
            // A Messbetrag of 0 € is the expected, positive case (below the Freibetrag) — render it as
            // an ok-status note with a proper title/subtitle rather than a glyph-prefixed dim string.
            const note = new Adw.ActionRow({
                title: _('Below the allowance'),
                subtitle: _('Base amount 0 € — the return is filed anyway'),
            });
            note.add_prefix(
                new Gtk.Image({
                    iconName: 'object-select-symbolic',
                    cssClasses: ['success'],
                    valign: Gtk.Align.CENTER,
                }),
            );
            this.gewst.add(note);
        }
    }

    private fillFeststellung(r: FeststellungReport | null): void {
        this.fest.clear();
        this._fest_group.set_visible(r != null);
        if (!r) return;
        this._fest_group.set_title(_('Feststellung (GbR)'));
        this.festPdfButton.set_sensitive(true);
        const f = r.result;
        this.fest
            .add(new Adw.ActionRow({ title: _('Income from a trade or business') }))
            .add_suffix(amountLabel(eur(f.einkuenfteGesamt), { heading: true }));
        for (const a of f.allocations) {
            const row = new Adw.ActionRow({
                title: markup(a.gesellschafter.name),
                subtitle: markup(`${pct(a.gesellschafter.quote)} · IdNr ${a.gesellschafter.steuerId}`),
            });
            row.add_suffix(amountLabel(eur(a.gesamtAnteil)));
            this.fest.add(row);
        }
    }

    /** Render a report's Prüf-Datenblatt to PDF and Save-As (shared helper, also used by the wizard). */
    private async exportPdf(loader: PdfLoader, toastLabel: string): Promise<void> {
        const entity = this.currentEntity;
        if (!entity) return;
        try {
            const { filename, bytes } = await loader(entity, this.currentYear);
            saveFileViaDialog(this, filename, bytes, toastLabel);
        } catch (err) {
            await errorDialog(this, _('PDF not available'), errorText(err));
        }
    }
}

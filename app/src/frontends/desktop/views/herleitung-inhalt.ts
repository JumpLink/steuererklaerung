/**
 * <BhHerleitungInhalt> — how a figure comes about. Everything shown comes from the core as it is; nothing is
 * computed here. A part or a booking with something behind it opens through the callbacks of the dialog.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { FigureChild, FigureExplanation, FigureRow } from '../../../core/actions/elster/explain.ts';
import type { FreiErgebnis, FreiTerm } from '../../../core/elster/frei-verfuegbar.ts';
import { herkunftText } from '../../../core/elster/zu-pruefen.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { _, _n, fmt } from '../i18n.ts';
import { phoneDialogScroller } from '../widgets/responsive.ts';
import Template from './herleitung-inhalt.blp?template';
import { BhHerleitungRow, type HerleitungLine } from './herleitung-row.ts';
import { herkunftNote } from './herkunft-note.ts';
import { markup } from './util.ts';

/** One line about how sure the figure is, e.g. "12 via receipts · 18 via rules". */
function mixText(mix: FigureExplanation['provenanceMix']): string {
    const parts: string[] = [];
    if (mix.document) parts.push(fmt(_n('{n} via receipt', '{n} via receipts', mix.document), { n: mix.document }));
    if (mix.rule) parts.push(fmt(_n('{n} via rule', '{n} via rules', mix.rule), { n: mix.rule }));
    if (mix.manual) parts.push(fmt(_('{n} manually'), { n: mix.manual }));
    if (mix.unclassified) parts.push(fmt(_('{n} unclassified'), { n: mix.unclassified }));
    return parts.length ? parts.join(' · ') : _('no bookings');
}

function ruleText({ provenance }: FigureRow): string | null {
    if (provenance.source !== 'rule') return null;
    if (provenance.matchedRule) return herkunftText(provenance);
    return provenance.rule ? fmt(_('Rule: {rule}'), { rule: provenance.rule }) : null;
}

function bookingText(row: FigureRow): string {
    const { documentId, aufteilung } = row.provenance;
    const parts = [
        deDate(row.date),
        row.purpose,
        row.category,
        ruleText(row),
        documentId != null && fmt(_('Receipt #{id}'), { id: documentId }),
        aufteilung && fmt(_('Part {n} of {total}'), { n: aufteilung.teilNr, total: aufteilung.teile.length }),
    ];
    return parts.filter(Boolean).join(' · ');
}

function termLine(term: FreiTerm): HerleitungLine {
    const line = { title: term.label, subtitle: term.erklaerung, sign: term.op };
    if (term.status === 'ok' || term.status === 'teilweise') return { ...line, amount: eur(term.betrag) };
    if (term.status === 'entfaellt') return { ...line, note: { label: _('does not apply'), css: 'dim-label' } };
    return { ...line, note: { label: _('not computable'), css: 'warning' } };
}

export class BhHerleitungInhalt extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhHerleitungInhalt',
                Template,
                InternalChildren: [
                    'scroller',
                    'summary',
                    'total',
                    'amount',
                    'no_amount',
                    'part',
                    'incomplete',
                    'parts',
                    'bookings',
                    'no_bookings',
                ],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _summary: Adw.PreferencesGroup;
    declare private _total: Adw.ActionRow;
    declare private _amount: Gtk.Label;
    declare private _no_amount: Gtk.Label;
    declare private _part: BhHerleitungRow;
    declare private _incomplete: Adw.ActionRow;
    declare private _parts: Adw.PreferencesGroup;
    declare private _bookings: Adw.PreferencesGroup;
    declare private _no_bookings: Adw.ActionRow;

    constructor(narrowSource: Gtk.Widget) {
        super();
        phoneDialogScroller(this._scroller, narrowSource);
    }

    /** A figure of the tax return. */
    showFigure(ex: FigureExplanation, open: { ref(ref: string): void; booking(row: FigureRow): void }): this {
        this.showTotal(ex.label, ex.formula, ex.value);
        if (ex.ref.kind === 'total' && ex.ref.id === 'gewinn')
            this._amount.add_css_class(ex.value >= 0 ? 'success' : 'error');
        this.showParts(ex.children.map((child) => this.childLine(child, open.ref)));
        this._bookings.set_visible(true);
        this._bookings.set_description(markup(mixText(ex.provenanceMix)));
        this._no_bookings.set_visible(ex.contributors.length === 0);
        for (const row of ex.contributors) this._bookings.add(this.bookingRow(row, open.booking));
        return this;
    }

    /** A combined figure of the overview, such as what is free to spend. */
    showResult(result: FreiErgebnis, open: (term: FreiTerm) => void): this {
        this.showTotal(result.label, `= ${result.formel}`, result.betrag);
        this._summary.set_description(markup(result.hinweis));
        this._incomplete.set_visible(!result.vollstaendig);
        this.showParts(
            result.terme.map((term) => ({
                ...termLine(term),
                open: term.zeilen.length ? () => open(term) : undefined,
            })),
        );
        return this;
    }

    /** One term of such a combined figure. */
    showTerm(term: FreiTerm): this {
        this._total.set_visible(false);
        this._part.set_visible(true);
        this._part.fill(termLine(term));
        this._parts.set_title(_('Derivation'));
        this.showParts(
            term.zeilen.map((line) => ({
                title: line.label,
                subtitle: line.herkunft,
                amount: line.betrag == null ? undefined : eur(line.betrag),
            })),
        );
        return this;
    }

    private showTotal(title: string, subtitle: string, amount: number | null): void {
        this._total.set_title(title);
        this._total.set_subtitle(subtitle);
        this._amount.set_visible(amount != null);
        this._no_amount.set_visible(amount == null);
        if (amount != null) this._amount.set_label(eur(amount));
    }

    private showParts(lines: readonly HerleitungLine[]): void {
        this._parts.set_visible(lines.length > 0);
        for (const line of lines) this._parts.add(new BhHerleitungRow().fill(line));
    }

    private childLine({ label, op, value, ref }: FigureChild, open: (ref: string) => void): HerleitungLine {
        return { title: label, sign: op, amount: eur(value), open: ref ? () => open(ref) : undefined };
    }

    private bookingRow(row: FigureRow, open: (row: FigureRow) => void): BhHerleitungRow {
        const line = new BhHerleitungRow().fill({
            title: row.counterparty || '—',
            subtitle: bookingText(row),
            note: herkunftNote(row.provenance),
            amount: eur(row.net),
            open: () => open(row),
        });
        if (!row.included) line.add_css_class('dim-label');
        return line;
    }
}

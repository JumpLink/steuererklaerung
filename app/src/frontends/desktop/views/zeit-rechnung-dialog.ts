/**
 * <BhZeitRechnungDialog> — asks for the terms before turning tracked time into an invoice draft.
 *
 * Deliberately small: the hours, the customer and the Leistungszeitraum are already known from the
 * entries — only the rate, the VAT rate and the rounding are decisions. It shows what the result
 * will be (hours × rate) BEFORE confirming, because the confirm is not undoable in practice: it
 * attaches the entries to the invoice, and they stop showing up as unbilled.
 *
 * There is no hourly rate in the master data yet, so it has to be entered per invoice. When rates
 * move onto the contact, this dialog is the one place that has to prefill from there.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { fmtDe } from '../../../core/lib/money.ts';
import { parseGermanInput } from '../../../core/lib/parsing.ts';
import { formatHours } from '../../../core/time/duration.ts';
import { _, fmt } from '../i18n.ts';
import { markup } from './util.ts';
import Template from './zeit-rechnung-dialog.blp?template';

export interface ZeitRechnungOptions {
    hourlyRate: number;
    vatRate: number;
    roundToMinutes: number;
}

export interface ZeitRechnungDialogInit {
    project: string;
    customer: string;
    hours: number;
    onConfirm: (opts: ZeitRechnungOptions) => void | Promise<void>;
}

/** Minutes per choice, in the order of the template. */
const ROUNDING = [0, 15, 30, 60];

/** VAT rates per choice, in the order of the template. 0 % is for Kleinunternehmer and §13b. */
const VAT_RATES = [0.19, 0.07, 0];

export class BhZeitRechnungDialog extends Adw.PreferencesDialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhZeitRechnungDialog',
                Template,
                InternalChildren: ['project', 'hourly_rate', 'vat', 'rounding', 'result'],
            },
            this,
        );
    }

    declare private _project: Adw.PreferencesGroup;
    declare private _hourly_rate: Adw.EntryRow;
    declare private _vat: Adw.ComboRow;
    declare private _rounding: Adw.ComboRow;
    declare private _result: Adw.ActionRow;

    constructor(private readonly init: ZeitRechnungDialogInit) {
        super();
        this._project.set_title(markup(init.project));
        this._project.set_description(
            markup(fmt(_('{hours} h for {customer}'), { hours: formatHours(init.hours), customer: init.customer })),
        );
        this.connect('map', () => this._hourly_rate.grab_focus());
    }

    /** What was chosen; the rate is 0 while none is typed. "120" and "120,50" both count. */
    private terms(): ZeitRechnungOptions {
        return {
            hourlyRate: Math.max(0, parseGermanInput(this._hourly_rate.get_text()) ?? 0),
            vatRate: VAT_RATES[this._vat.get_selected()],
            roundToMinutes: ROUNDING[this._rounding.get_selected()],
        };
    }

    private _onTerms(): void {
        // The template sets its own values before the dialog knows what it is about.
        if (!this.init) return;
        const { hourlyRate: rate, vatRate, roundToMinutes } = this.terms();
        if (rate <= 0) {
            this._result.set_subtitle(_('Enter an hourly rate'));
            return;
        }
        const step = roundToMinutes / 60;
        const hours = step ? Math.ceil(this.init.hours / step) * step : this.init.hours;
        const net = Math.round(hours * rate * 100) / 100;
        const gross = Math.round(net * (1 + vatRate) * 100) / 100;
        this._result.set_subtitle(
            fmt(_('{hours} h × {rate} € = {net} € net · {gross} € gross'), {
                hours: formatHours(hours),
                rate: fmtDe(rate),
                net: fmtDe(net),
                gross: fmtDe(gross),
            }),
        );
    }

    private _onConfirm(): void {
        const terms = this.terms();
        if (terms.hourlyRate <= 0) {
            this._hourly_rate.grab_focus();
            return;
        }
        this.close();
        void Promise.resolve(this.init.onConfirm(terms));
    }
}

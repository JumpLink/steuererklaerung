/**
 * <BhLaufendeKostenView> — the „Laufende Kosten" tab of the Buchungen hub (Idee 8).
 *
 * In the Buchungen hub because a series IS a set of bookings: every row unfolds into its payments, and
 * each payment opens the booking sheet. Not entity-blind like Fristen, and for a `privat` entity too
 * (rent, insurance).
 *
 * Proposals first, each with Bestätigen · Korrigieren · „Keine laufenden Kosten" (and „Beendet" for a
 * series that stopped); then the confirmed ones with their next expected payment, then what was
 * decided otherwise — each with „Zurücknehmen". A decision is one click, stored on the entity; the tab
 * re-reads afterwards so every list shows what the core now says.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './laufende-kosten-view.blp?template';
import {
    entscheideLaufendeKosten,
    loadLaufendeKosten,
    type LaufendeKosten,
    type LaufendeKostenUebersicht,
    type LkEntscheidungInput,
} from '../../../core/presenters/laufende-kosten.ts';
import { zuBestaetigenTitel } from '../../../core/elster/laufende-kosten.ts';
import { loadEnrichedTransactions } from '../../../core/presenters/buchungen.ts';
import { appSession } from '../data/session.ts';
import { loadDms } from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { deDate } from '../../../core/lib/format.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { GroupRows, LoadToken, applyScrollHook, loadIntoStack } from './util.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { BhSerieKorrigierenDialog } from './serie-korrigieren-dialog.ts';
import { BhSerieRow } from './serie-row.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { BhTxDetailDialog } from './tx-detail-dialog.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';

/**
 * What the toast says after a decision.
 *
 * A function, not a `Record` constant: a constant is built at import time, and a label resolved
 * before the frontend registers its translator stays English for good.
 */
function gespeichertText(status: LkEntscheidungInput['status']): string {
    switch (status) {
        case 'bestaetigt':
            return _('Confirmed as a recurring cost');
        case 'abgelehnt':
            return _('Remembered as “no recurring cost”');
        case 'beendet':
            return _('Remembered as ended');
        case 'vorschlag':
            return _('Decision taken back');
    }
}

export class BhLaufendeKostenView extends Adw.Bin {
    declare private _breakpoint_bin: Adw.BreakpointBin;
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _open_series: Adw.PreferencesGroup;
    declare private _help: BhGlossaryHelp;
    declare private _nothing_open: BhLeerHinweis;
    declare private _confirmed: Adw.PreferencesGroup;
    declare private _declined: Adw.PreferencesGroup;
    declare private _ended: Adw.PreferencesGroup;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhLaufendeKostenView',
                Template,
                InternalChildren: [
                    'breakpoint_bin',
                    'stack',
                    'error_page',
                    'scroller',
                    'open_series',
                    'help',
                    'nothing_open',
                    'confirmed',
                    'declined',
                    'ended',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private entity?: AppEntity;
    private year = 0;

    private readonly openSeries: GroupRows;
    private readonly confirmed: GroupRows;
    private readonly declined: GroupRows;
    private readonly ended: GroupRows;
    private readonly serien: BhSerieRow[] = [];

    constructor(params?: Partial<Adw.Bin.ConstructorProps>) {
        super(params);
        this.openSeries = new GroupRows(this._open_series);
        this.confirmed = new GroupRows(this._confirmed);
        this.declined = new GroupRows(this._declined);
        this.ended = new GroupRows(this._ended);
        // Every fill makes new rows, and `current-breakpoint` fires only when the width crosses
        // 450 px, so the view tells its rows instead of each of them listening.
        this._breakpoint_bin.connect('notify::current-breakpoint', () => {
            for (const serie of this.serien) serie.setNarrow(this.narrow);
        });
    }

    private get narrow(): boolean {
        return this._breakpoint_bin.get_current_breakpoint() !== null;
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Recurring costs could not be loaded'),
            load: () => loadLaufendeKosten(appSession(), entity),
            fill: (u) => {
                this.render(u);
                applyScrollHook(this._scroller);
                if (process.env.STEUER_APP_DEBUG) {
                    console.error(
                        `[app] Laufende Kosten ok: ${u.vorschlaege.length} offen, ${u.bestaetigt.length} bestätigt`,
                    );
                }
            },
        });
    }

    private render({ vorschlaege, bestaetigt, abgelehnt, beendet, datenstand }: LaufendeKostenUebersicht): void {
        this.serien.length = 0;
        this._help.explain('laufende-kosten');
        // markup-ok: numbers / catalogue text only
        this._open_series.set_title(vorschlaege.length ? zuBestaetigenTitel(vorschlaege.length) : _('Recurring costs'));
        const what = _(
            'Regular debits to the same recipient, detected from all bookings. Only confirmed ones count in Free to spend and drop out of the money checks.',
        );
        const asOf = datenstand ? ` ${fmt(_('Data as of {date}.'), { date: deDate(datenstand) })}` : '';
        // markup-ok: numbers / catalogue text only
        this._open_series.set_description(what + asOf);
        this._nothing_open.set_visible(vorschlaege.length === 0);
        this._nothing_open.description = bestaetigt.length
            ? _('Every detected series is decided.')
            : _(
                  'No debits at a fixed interval found — monthly and quarterly need three payments, twice a year and yearly need two.',
              );
        this.openSeries.fill(this.listRows(vorschlaege, 'vorschlag'));
        this.confirmed.fill(this.listRows(bestaetigt, 'bestaetigt'));
        this._confirmed.set_visible(bestaetigt.length > 0);
        this.declined.fill(this.listRows(abgelehnt, 'abgelehnt'));
        this._declined.set_visible(abgelehnt.length > 0);
        this.ended.fill(this.listRows(beendet, 'beendet'));
        this._ended.set_visible(beendet.length > 0);
    }

    private listRows(serien: LaufendeKosten[], status: LaufendeKosten['status']): BhSerieRow[] {
        const rows = serien.map(
            (k) =>
                new BhSerieRow(k, status, {
                    decide: (to) => void this.entscheide(k, { status: to }),
                    correct: () => void this.korrigieren(k),
                    openPayment: (id, datum) => void this.openTx(id, datum),
                }),
        );
        for (const row of rows) row.setNarrow(this.narrow);
        this.serien.push(...rows);
        return rows;
    }

    private async entscheide(k: LaufendeKosten, e: LkEntscheidungInput): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        try {
            entscheideLaufendeKosten(appSession(), entity, k.key, e);
            showToast(`${gespeichertText(e.status)}: ${k.empfaenger}`);
            this.reload(entity, this.year);
        } catch (err) {
            await errorDialog(this, _('Decision not saved'), errorText(err));
        }
    }

    /** Confirm with a corrected interval and/or amount. */
    private async korrigieren(k: LaufendeKosten): Promise<void> {
        const correction = await new BhSerieKorrigierenDialog(k).ask(this);
        if (correction) await this.entscheide(k, { status: 'bestaetigt', ...correction });
    }

    private async openTx(id: string, datum: string): Promise<void> {
        const entity = this.entity;
        if (!entity) return;
        const year = Number(datum.slice(0, 4));
        try {
            const row = (await loadEnrichedTransactions(appSession(), entity, year)).rows.find((r) => r.id === id);
            if (!row) throw new Error(_('The booking was not found.'));
            let paperlessBase: string | null = null;
            try {
                paperlessBase = loadDms(entity).paperlessUrl ?? null;
            } catch {
                paperlessBase = null;
            }
            new BhTxDetailDialog().openOver(this, row, paperlessBase, {
                entity,
                year,
                onChanged: () => {
                    appSession().invalidate(entity.id, year);
                    this.reload(entity, this.year);
                },
            });
        } catch (err) {
            await errorDialog(this, _('Booking not opened'), errorText(err));
        }
    }
}

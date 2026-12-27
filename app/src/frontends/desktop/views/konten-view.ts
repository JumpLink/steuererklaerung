/**
 * <BhKontenView> — the connected accounts of all entities (Qonto, FinTS, CAMT file, PayPal) and, below them,
 * what sending to ELSTER needs. Sync and disconnect go through the same core actions the web uses.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { logTiming } from '@steuererklaerung/shared';
import { accountSyncScope } from '../../../core/accounts/connections.ts';
import type { ApiCheckReport } from '../../../core/actions/check-apis.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { AccountSyncReport, ConnectionInfo } from '../../../core/presenters/konten.ts';
import { clearYearCache } from '../data/assistent.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, _n, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import type { ViewAction } from '../view.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import { errorDialog } from './dialogs.ts';
import './eric-bereich.ts';
import type { BhEricBereich } from './eric-bereich.ts';
import Template from './konten-view.blp?template';
import { BhAddAccountDialog } from './konto-hinzufuegen-dialog.ts';
import { BhKontoKarte } from './konto-karte.ts';
import { BhKontoTrennenDialog } from './konto-trennen-dialog.ts';
import { syncSummary } from './konto-worte.ts';
import { LoadToken, applyScrollHook, loadIntoStack } from './util.ts';
import { BhVerbindungenGeprueftDialog } from './verbindungen-geprueft-dialog.ts';

export class BhKontenView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhKontenView',
                Template,
                InternalChildren: [
                    'scroller',
                    'stack',
                    'error_page',
                    'count',
                    'probe',
                    'add',
                    'empty',
                    'cards',
                    'eric',
                ],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _count: Gtk.Label;
    declare private _probe: Gtk.Button;
    declare private _add: Gtk.Button;
    declare private _empty: Adw.StatusPage;
    declare private _cards: Gtk.FlowBox;
    declare private _eric: BhEricBereich;

    private readonly token = new LoadToken();

    constructor() {
        super();
        hideOnPhone(this._probe);
        hideOnPhone(this._add);
    }

    /** What the content header offers on a phone: connect an account, check the connections. */
    headerActions(): ViewAction[] {
        return [
            { label: _('Add account'), primary: true, run: () => this._onAddAccount() },
            {
                label: _('Check connections'),
                iconName: 'network-transmit-receive-symbolic',
                run: () => void this._onCheckConnections(),
            },
        ];
    }

    /** The accounts are those of every entity; only the ERiC card belongs to this one. */
    reload(entity: AppEntity, _year: number): void {
        const start = performance.now();
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Accounts could not be loaded'),
            load: () => reads.connections(),
            fill: (accounts) => {
                logTiming('konten-view.connections', performance.now() - start);
                this.fillConnections(accounts);
                // The look for ERiC must not hold up the accounts.
                void this._eric.load(entity).then(() => applyScrollHook(this._scroller));
                if (process.env.STEUER_APP_DEBUG) console.error(`[app] Konten ok: ${accounts.length} Konten`);
            },
        });
    }

    private fillConnections(accounts: readonly ConnectionInfo[]): void {
        const live = accounts.filter((account) => account.live).length;
        this._count.set_label(
            fmt(_n('{total} account · {live} live', '{total} accounts · {live} live', accounts.length), {
                total: accounts.length,
                live,
            }),
        );
        this._empty.set_visible(accounts.length === 0);
        this._cards.set_visible(accounts.length > 0);
        this._cards.remove_all();
        for (const account of accounts)
            this._cards.append(
                new BhKontoKarte(account, {
                    sync: (card) => void this.sync(account, card),
                    disconnect: () => void this.disconnectAccount(account),
                }),
            );
        this.applyAddAccountHook();
    }

    /** Only the cards, after a write: the page stays where it is and ERiC is not looked for again. */
    private async reloadConnections(): Promise<void> {
        const token = this.token.next();
        try {
            const accounts = await reads.connections();
            if (token === this.token.current) this.fillConnections(accounts);
        } catch (err) {
            showToast(fmt(_('Accounts could not be reloaded: {error}'), { error: errorText(err) }));
        }
    }

    /**
     * `STEUER_APP_ADD_ACCOUNT=choose|file|qonto|fints|assign` (dev/testing hook): open the dialog on that
     * page. Unlike a popover, an Adw.Dialog renders INSIDE the window and therefore shows up in the
     * devtools capture — so these pages can actually be looked at rather than assumed.
     */
    private applyAddAccountHook(): void {
        const page = process.env.STEUER_APP_ADD_ACCOUNT;
        if (!page) return;
        const dialog = new BhAddAccountDialog(() => {}, this);
        dialog.openPage(page);
        dialog.present(this);
    }

    /** Ask every service whether it answers, and show the answers. */
    private async _onCheckConnections(): Promise<void> {
        this._probe.set_sensitive(false);
        try {
            const report = (await runAction('check_apis', {}, { origin: 'desktop' })) as ApiCheckReport;
            new BhVerbindungenGeprueftDialog(report).present(this);
        } catch (err) {
            showToast(fmt(_('Check failed: {error}'), { error: errorText(err) }));
        } finally {
            this._probe.set_sensitive(true);
        }
    }

    private _onAddAccount(): void {
        const dialog = new BhAddAccountDialog((message, changed) => {
            showToast(message);
            if (!changed) return;
            this.figuresChanged();
            void this.reloadConnections();
            this.activate_action('win.setup-changed', null);
        }, this);
        dialog.present(this);
    }

    /** Every tax figure is computed from the bookings, so nothing built from the old ones may stay. */
    private figuresChanged(): void {
        appSession().invalidate();
        clearYearCache();
    }

    private async sync(account: ConnectionInfo, card: BhKontoKarte): Promise<void> {
        card.syncing = true;
        try {
            const { accounts } = (await runAction(
                'sync_transactions',
                { account: accountSyncScope(account) },
                { origin: 'desktop' },
            )) as { accounts: AccountSyncReport[] };
            this.figuresChanged();
            showToast(syncSummary(account, accounts), 5);
            void this.reloadConnections();
        } catch (err) {
            card.syncing = false;
            showToast(fmt(_('Sync failed: {error}'), { error: errorText(err) }), 5);
        }
    }

    private async disconnectAccount(account: ConnectionInfo): Promise<void> {
        const mode = await new BhKontoTrennenDialog().ask(this, account);
        if (!mode) return;
        try {
            const { transactions } = (await runAction(
                'remove_connection',
                { accountKey: account.accountKey, mode },
                { origin: 'desktop' },
            )) as { transactions: number };
            if (mode === 'delete-all') this.figuresChanged();
            showToast(
                mode === 'delete-all'
                    ? fmt(
                          _n(
                              'Disconnected · {n} transaction deleted',
                              'Disconnected · {n} transactions deleted',
                              transactions,
                          ),
                          { n: transactions },
                      )
                    : _('Sync stopped — data kept'),
            );
            void this.reloadConnections();
        } catch (err) {
            await errorDialog(this, _('Disconnect failed'), errorText(err));
        }
    }
}

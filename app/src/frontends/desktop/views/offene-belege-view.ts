/**
 * <BhOffeneBelegeView> — the expenses that claim input VAT but have no invoice, by month.
 *
 * A row opens the choice of a receipt. "Match automatically" first shows what it found, then links
 * exactly that; what is ambiguous stays for a choice by hand.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './offene-belege-view.blp?template';
import { loadOffeneBelege, type BelegGapRow, type OffeneBelegeData } from '../../../core/presenters/belege.ts';
import { appSession } from '../data/session.ts';
import { runAutoLink, undoAutoLink } from '../data/beleg-review.ts';
import type { AppEntity } from '../entities.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { BhAmountNextRow } from './amount-next-row.ts';
import { clearChildren, LoadToken, loadIntoStack, MONTHS } from './util.ts';
import { BhBelegLinkDialog } from './beleg-link-dialog.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { showToast, showUndoToast } from '../toast.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';

export class BhOffeneBelegeView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _gap_banner: Adw.Banner;
    declare private _all_clear: Adw.PreferencesGroup;
    declare private _all_clear_row: Adw.ActionRow;
    declare private _months_box: Gtk.Box;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhOffeneBelegeView',
                Template,
                InternalChildren: ['stack', 'error_page', 'gap_banner', 'all_clear', 'all_clear_row', 'months_box'],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    /** Kept so a candidate link can reload the worklist for the same entity/year. */
    private entity?: AppEntity;
    private year = 0;
    /** The current gap bookings — what "Automatisch zuordnen" tries to resolve. */
    private gapTxIds: string[] = [];
    private autoLinkBusy = false;

    private _onAutoLink(): void {
        void this.autoLink();
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Could not determine the missing receipts'),
            load: () => loadOffeneBelege(appSession(), entity, year),
            fill: (data) => this.fill(data, year),
        });
    }

    private fill(data: OffeneBelegeData, year: number): void {
        const { totalCount: n, totalVat, months } = data;
        this._gap_banner.set_revealed(n > 0);
        if (n > 0) {
            this._gap_banner.set_title(
                fmt(
                    _n(
                        '{n} transaction with input VAT but no receipt · {amount} affected',
                        '{n} transactions with input VAT but no receipt · {amount} affected',
                        n,
                    ),
                    { n, amount: eur(totalVat) },
                ),
            );
        }
        this.gapTxIds = months.flatMap((m) => m.rows.map((r) => r.id));
        this._all_clear.set_visible(months.length === 0);
        this._all_clear_row.set_subtitle(
            fmt(_('Every expense with input VAT in {year} is linked to a receipt.'), { year }),
        );
        clearChildren(this._months_box);
        for (const m of months) this._months_box.append(this.monthGroup(m, year));
        this._months_box.set_visible(months.length > 0);
        // Counts only — never a euro figure (privacy: no financial figures in logs).
        if (process.env.STEUER_APP_DEBUG) console.error(`[app] Offene Belege ${year} ok: ${data.totalCount} offen`);
        // STEUER_APP_LINK_DIALOG=1 (dev/testing hook): open the picker on the first gap booking, so
        // the dialog can be captured. An Adw.Dialog renders inside the window and shows up in the
        // devtools screenshot.
        if (process.env.STEUER_APP_LINK_DIALOG === '1') {
            const first = data.months.flatMap((m) => m.rows)[0];
            if (first) this.openLinkDialog(first);
        }
    }

    private monthGroup(m: { month: number; rows: BelegGapRow[]; vat: number }, year: number): Adw.PreferencesGroup {
        const group = new Adw.PreferencesGroup({
            // markup-ok: numbers / catalogue text only
            title: `${MONTHS[m.month] ?? m.month} ${year}`,
            // markup-ok: numbers / catalogue text only
            description: fmt(_('{n} open · {amount} input VAT'), { n: m.rows.length, amount: eur(m.vat) }),
        });
        for (const r of m.rows) group.add(this.gapRow(r));
        return group;
    }

    /** One expense, with the input VAT at stake. */
    private gapRow(r: BelegGapRow): BhAmountNextRow {
        const facts = [deDate(r.bookingDate), fmt(_('net {amount}'), { amount: eur(Math.abs(r.net)) })];
        if (r.purpose && r.counterparty) facts.push(r.purpose.trim());
        const row = new BhAmountNextRow({
            title: r.counterparty?.trim() || r.purpose?.trim() || '—',
            subtitle: facts.join('  ·  '),
            amount: eur(Math.abs(r.vat)),
            accent: 'error',
            open: () => this.openLinkDialog(r),
        });
        row.set_tooltip_text(_('Link receipt'));
        return row;
    }

    /**
     * "Automatisch zuordnen": dry-run first (plan the unambiguous hits — pickBestMatch's rule, one
     * receipt backs one booking), show the plan for confirmation, then execute exactly it and reload.
     * Ambiguous/unmatched bookings stay for the per-row manual picker.
     */
    private async autoLink(): Promise<void> {
        if (!this.entity || this.autoLinkBusy || this.gapTxIds.length === 0) return;
        const entity = this.entity;
        const year = this.year;
        // Snapshot the worklist NOW — a reload during the dry-run/dialog awaits must not let the
        // execute run against a different set than the one previewed.
        const txIds = [...this.gapTxIds];
        this.autoLinkBusy = true;
        try {
            showToast(_('Looking for unambiguous matches …'));
            const plan = await runAutoLink(entity, txIds, true);
            if (plan.planned.length === 0) {
                showToast(_('No unambiguous matches — please match by hand.'));
                return;
            }
            const rest = plan.ambiguous.length + plan.unmatched.length;
            const pairs = plan.planned
                .slice(0, 6)
                .map(
                    (p) =>
                        `• ${deDate(p.bookingDate)} ${p.counterparty ?? '—'} ⇄ ${p.docTitle ?? p.docCorrespondent ?? p.documentId}`,
                )
                .join('\n');
            const more =
                plan.planned.length > 6
                    ? `\n… ${fmt(_n('and {n} more', 'and {n} more', plan.planned.length - 6), { n: plan.planned.length - 6 })}`
                    : '';
            const ok = await confirmDialog(this, {
                heading: _('Match automatically'),
                body:
                    fmt(
                        _n(
                            '{n} unambiguous match will be linked:',
                            '{n} unambiguous matches will be linked:',
                            plan.planned.length,
                        ),
                        { n: plan.planned.length },
                    ) +
                    `\n\n${pairs}${more}` +
                    (rest > 0
                        ? `\n\n${fmt(
                              _n(
                                  '{n} transaction remains for manual review.',
                                  '{n} transactions remain for manual review.',
                                  rest,
                              ),
                              { n: rest },
                          )}`
                        : ''),
                confirmLabel: _('Link'),
            });
            if (!ok) return;
            const result = await runAutoLink(entity, txIds, false);
            if (result.errors.length > 0) {
                await errorDialog(this, _('Not every link succeeded'), result.errors.map((e) => e.message).join('\n'));
            }
            const writtenPairs = result.planned.filter(
                (p) => !result.errors.some((e) => e.txId === p.txId && e.documentId === p.documentId),
            );
            showUndoToast(
                fmt(_n('{n} receipt linked', '{n} receipts linked', result.linked), { n: result.linked }),
                () => {
                    void (async () => {
                        const failed = await undoAutoLink(entity, writtenPairs);
                        if (failed.length > 0) {
                            await errorDialog(this, _('Undo incomplete'), failed.map((f) => f.message).join('\n'));
                        } else {
                            showToast(_('Undone'));
                        }
                        // Reload only when the view still shows this entity/year — otherwise the
                        // cache drop in undoAutoLink is enough and the current view state stands.
                        if (this.entity?.id === entity.id && this.year === year) this.reload(entity, year);
                    })();
                },
            );
            if (this.entity?.id === entity.id && this.year === year) this.reload(entity, year);
        } catch (err) {
            await errorDialog(this, _('Matching failed'), errorText(err));
        } finally {
            this.autoLinkBusy = false;
        }
    }

    /** Open the candidate picker for one gap booking; reload the worklist after a successful link. */
    private openLinkDialog(r: BelegGapRow): void {
        if (!this.entity) return;
        const entity = this.entity;
        const year = this.year;
        const dialog = new BhBelegLinkDialog();
        dialog.onLinked = () => this.reload(entity, year);
        dialog.openOver(this, entity, r);
    }
}

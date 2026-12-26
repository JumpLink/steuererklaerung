/**
 * <BhProjektDetailDialog> — one project with what it earned (Idee 14): the Projektergebnis of the year
 * (Umsatz − Kosten, hours and the result per hour), the issued invoices behind the Umsatz, the expenses
 * assigned to it with where each assignment comes from, and the project's rules.
 *
 * Every figure is the core's (`presenters/projekt.ts`); the dialog reads it again after each change, so
 * what it shows is what the CLI and the MCP tool would answer. The result is an internal evaluation, not
 * a tax figure — the header says so.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { deDate, eur } from '../../../core/lib/format.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { loadProjektAnsicht, type ProjektAnsicht } from '../../../core/presenters/projekt.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { appSession } from '../data/session.ts';
import { _, _n, _p, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import type { AppEntity } from '../entities.ts';
import { showToast } from '../toast.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { errorDialog } from './dialogs.ts';
import { BhActionRow } from './action-row.ts';
import { BhAmountRow } from './amount-row.ts';
import Template from './projekt-detail-dialog.blp?template';
import { markup } from './util.ts';

type Projekt = ProjektAnsicht['projekte'][number];

export class BhProjektDetailDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhProjektDetailDialog',
                Template,
                InternalChildren: [
                    'page',
                    'result_group',
                    'result_help',
                    'revenue',
                    'costs',
                    'result',
                    'hours',
                    'costs_group',
                    'no_costs',
                    'invoices_group',
                    'rules_group',
                    'new_rule',
                ],
            },
            this,
        );
    }

    declare private _page: Adw.PreferencesPage;
    declare private _result_group: Adw.PreferencesGroup;
    declare private _result_help: BhGlossaryHelp;
    declare private _revenue: BhAmountRow;
    declare private _costs: BhAmountRow;
    declare private _result: BhAmountRow;
    declare private _hours: BhAmountRow;
    declare private _costs_group: Adw.PreferencesGroup;
    declare private _no_costs: Adw.ActionRow;
    declare private _invoices_group: Adw.PreferencesGroup;
    declare private _rules_group: Adw.PreferencesGroup;
    declare private _new_rule: Adw.EntryRow;

    private entity!: AppEntity;
    private year = 0;
    private projectId = '';
    private hooks: { onEdit: () => void; onChanged: () => void } = { onEdit: () => {}, onChanged: () => {} };
    /** The rows made from the figures, with the group each stands in. */
    private listRows: Array<[Adw.PreferencesGroup, Gtk.Widget]> = [];

    openOver(
        parent: Gtk.Widget,
        entity: AppEntity,
        year: number,
        projectId: string,
        hooks: { onEdit: () => void; onChanged: () => void },
    ): void {
        this.entity = entity;
        this.year = year;
        this.projectId = projectId;
        this.hooks = hooks;
        this._result_help.explain('projektergebnis');
        phoneSizeDialog(this, 720, parent);
        this.present(parent);
        void this.refresh();
    }

    private _onEdit(): void {
        this.close();
        this.hooks.onEdit();
    }

    /** Re-read the figures and refill the groups — after every write, so the dialog never shows stale costs. */
    private async refresh(): Promise<void> {
        try {
            this.fill(await loadProjektAnsicht(appSession(), this.entity, this.year));
        } catch (err) {
            void errorDialog(this, _('The project could not be loaded'), errorText(err));
        }
    }

    private fill(a: ProjektAnsicht): void {
        for (const [group, row] of this.listRows) group.remove(row);
        this.listRows = [];
        const p = a.projekte.find((x) => x.projectId === this.projectId);
        if (!p) {
            this.close();
            return;
        }
        this.set_title(p.name);
        this.fillResult(p, a.year);
        this.fillCosts(p);
        this.fillInvoices(p);
        this.fillRules(a);
        this._page.set_visible(true);
    }

    private addListRow(group: Adw.PreferencesGroup, row: Gtk.Widget): void {
        group.add(row);
        this.listRows.push([group, row]);
    }

    private fillResult(p: Projekt, year: number): void {
        // markup-ok: numbers / catalogue text only
        this._result_group.set_title(fmt(_('Project result {year}'), { year }));
        const invoices = p.rechnungen.length;
        const expenses = p.ausgaben.length;
        this._revenue.fill(
            { subtitle: fmt(_n('{n} invoice', '{n} invoices', invoices), { n: invoices }) },
            eur(p.umsatz),
        );
        this._costs.fill(
            { subtitle: fmt(_n('{n} expense', '{n} expenses', expenses), { n: expenses }) },
            eur(p.kosten === 0 ? 0 : -p.kosten),
        );
        this._result.fill({}, eur(p.ergebnis), p.ergebnis >= 0 ? 'success' : 'error');
        this._hours.set_visible(p.stunden != null);
        if (p.stunden == null) return;
        const perHour = p.ergebnisProStunde ?? 0;
        this._hours.fill(
            { subtitle: fmt(_('{hours} h recorded'), { hours: fmtDe(p.stunden) }) },
            `${eur(perHour)} / h`,
            perHour >= 0 ? 'success' : 'error',
        );
    }

    /** The assigned expenses, the latest first, each with a way out of the project. */
    private fillCosts(p: Projekt): void {
        this._no_costs.set_visible(p.ausgaben.length === 0);
        const sorted = [...p.ausgaben].sort((x, y) => y.bookingDate.localeCompare(x.bookingDate));
        for (const k of sorted) {
            const manuell = k.herkunft.art === 'manuell';
            const teil = k.teilNr != null ? ` · ${fmt(_('Part {n}'), { n: k.teilNr })}` : '';
            const what = k.counterparty?.trim() || k.purpose?.trim();
            const row = new BhActionRow(
                {
                    title: what || k.category,
                    subtitle: `${deDate(k.bookingDate)} · ${k.category}${teil} · ${k.herkunft.label}`,
                },
                {
                    label: manuell ? _('Take back') : _('Remove'),
                    tooltip: fmt(
                        manuell ? _('Take the assignment back: {what}') : _('Take out of the project: {what}'),
                        {
                            what: what || k.txId,
                        },
                    ),
                    run: () => void this.nimmHeraus(k.txId, k.teilNr, manuell),
                },
                eur(-k.net),
            );
            row.set_title_lines(1);
            this.addListRow(this._costs_group, row);
        }
    }

    private fillInvoices(p: Projekt): void {
        const open = p.rechnungenOhneProjekt;
        this._invoices_group.set_visible(p.rechnungen.length > 0 || open > 0);
        this._invoices_group.set_description(
            open > 0
                ? fmt(
                      _n(
                          '{n} invoice of this customer without a project — assign it in the invoice under “Project”.',
                          '{n} invoices of this customer without a project — assign them in the invoice under “Project”.',
                          open,
                      ),
                      { n: open },
                  )
                : null,
        );
        for (const r of p.rechnungen) {
            const anteil =
                r.anteil < 1 ? ` · ${fmt(_('{percent} % of the hours'), { percent: Math.round(r.anteil * 100) })}` : '';
            const how = r.herkunft === 'direkt' ? _('assigned directly') : _('via time entries');
            const words = { title: r.nummer ?? _('(draft)'), subtitle: `${deDate(r.datum)} · ${how}${anteil}` };
            this.addListRow(this._invoices_group, new BhAmountRow().fill(words, eur(r.netto)));
        }
    }

    /** The rules of the project, in front of the entry for a new one. */
    private fillRules(a: ProjektAnsicht): void {
        this._rules_group.remove(this._new_rule);
        this._new_rule.set_text('');
        for (const r of a.regeln.filter((x) => x.projekt === this.projectId)) {
            const exceptions = r.ausnahmen?.length ?? 0;
            const aus = exceptions
                ? ` · ${fmt(_n('{n} exception', '{n} exceptions', exceptions), { n: exceptions })}`
                : '';
            const row = new BhActionRow(
                {
                    title: fmt(_('“{pattern}”'), { pattern: r.muster }),
                    subtitle: `${fmt(_n('assigns {n} expense', 'assigns {n} expenses', r.treffer), { n: r.treffer })}${aus}`,
                },
                {
                    label: _('Remove rule'),
                    tooltip: fmt(_('Remove rule: {pattern}'), { pattern: r.muster }),
                    run: () => void this.removeRule(r.muster),
                },
            );
            this.addListRow(this._rules_group, row);
        }
        this._rules_group.add(this._new_rule);
    }

    /** Take an expense out of the project: a decision is taken back, a rule's hit is told „kein Projekt". */
    private async nimmHeraus(txId: string, teilNr: number | undefined, manuell: boolean): Promise<void> {
        try {
            const session = appSession();
            const opts = { origin: 'desktop' as const, context: { extra: { session } } };
            if (manuell) {
                const r = (await runAction(
                    'unassign_project',
                    { entityId: this.entity.id, year: this.year, transactionIds: [txId], partNumber: teilNr },
                    opts,
                )) as { zurueckgenommen?: Array<{ id: string; danach: string }> };
                showToast(r.zurueckgenommen?.[0]?.danach ?? _('Assignment taken back'));
            } else {
                await runAction(
                    'assign_project',
                    { entityId: this.entity.id, year: this.year, transactionIds: [txId], projectId: null },
                    opts,
                );
                showToast(_('Taken out of the project — the rule now leaves this expense alone'));
            }
            this.hooks.onChanged();
            await this.refresh();
        } catch (err) {
            void errorDialog(this, _('Could not change'), errorText(err));
        }
    }

    private async removeRule(pattern: string): Promise<void> {
        try {
            await runAction(
                'remove_project_rule',
                { entityId: this.entity.id, pattern, projectId: this.projectId },
                { origin: 'desktop' },
            );
            showToast(_('Rule removed — assignments by hand stay'));
            this.hooks.onChanged();
            await this.refresh();
        } catch (err) {
            void errorDialog(this, _p('rule', 'Could not remove'), errorText(err));
        }
    }

    private async _onNewRule(): Promise<void> {
        const pattern = this._new_rule.get_text().trim();
        if (!pattern) return;
        try {
            const r = (await runAction(
                'remember_project_rule',
                { entityId: this.entity.id, pattern, projectId: this.projectId },
                { origin: 'desktop', context: { extra: { session: appSession() } } },
            )) as { added: boolean };
            showToast(
                r.added
                    ? fmt(_('Rule remembered: “{pattern}”'), { pattern: markup(pattern) })
                    : _('This rule already existed'),
            );
            this.hooks.onChanged();
            await this.refresh();
        } catch (err) {
            void errorDialog(this, _('Could not save'), errorText(err));
        }
    }
}

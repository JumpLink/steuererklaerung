/**
 * <BhSteuererklaerungView> — the way to the annual return: what it comes to, whether it can be filed, and the
 * steps up to that, the last one being the submission itself.
 *
 * It shows the {@link TaxReturnPlan} of the core and decides nothing about tax. It can be filed only when the
 * plan is ready AND no cross-check failed.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { CrossCheckResult } from '../../../core/actions/elster/cross-checks.ts';
import type { EstWaterfallRow } from '../../../core/actions/elster/est.ts';
import type { StepStatus, TaxReturnPlan, WizardStep } from '../../../core/actions/elster/wizard.ts';
import {
    summarizeCrossChecks,
    type CrossCheckStatus,
    type CrossCheckSummary,
} from '../../../core/elster/cross-check-summary.ts';
import {
    snapshotFormsFromPlan,
    ustvaTargetsForYear,
    type SubmissionTarget,
} from '../../../core/elster/submission-targets.ts';
import type { AppEntity } from '../entities.ts';
import { _, _n, fmt } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { BhToggleTabs } from '../widgets/toggle-tabs.ts';
import { BhAbsendenSection } from './absenden-section.ts';
import { BhAmountRow, type AmountAccent } from './amount-row.ts';
import { BhEstThemaRow } from './est-thema-row.ts';
import './steuer-ergebnis-karte.ts';
import type { BhSteuerErgebnisKarte } from './steuer-ergebnis-karte.ts';
import { BhSteuerSchritt } from './steuer-schritt.ts';
import Template from './steuererklaerung-view.blp?template';
import { GroupRows, LoadToken, loadIntoStack } from './util.ts';

const STEP_ICON: Record<StepStatus, string> = {
    ok: 'object-select-symbolic',
    warn: 'dialog-warning-symbolic',
    blocked: 'dialog-error-symbolic',
    info: 'dialog-information-symbolic',
};

const CHECK_ICON: Record<CrossCheckStatus, string> = {
    ok: STEP_ICON.ok,
    warn: STEP_ICON.warn,
    error: STEP_ICON.blocked,
    info: STEP_ICON.info,
};

function waterfallRow({ label, value, emphasis }: EstWaterfallRow): BhAmountRow {
    const sign: AmountAccent = value.trim().startsWith('+') ? 'success' : 'error';
    const accents: AmountAccent[] =
        emphasis === 'result' ? [sign, 'heading'] : [emphasis === 'total' ? 'heading' : 'dim-label'];
    const row = new BhAmountRow().fill({ title: label }, value, ...accents);
    if (emphasis) row.add_css_class('heading');
    return row;
}

/** What can be sent from here: the annual forms, and the USt-VA in the rhythm the entity files it in. */
function submissionTargets(plan: TaxReturnPlan, { elster, dmsType }: AppEntity, year: number): SubmissionTarget[] {
    const annual = snapshotFormsFromPlan(plan.forms.map((f) => f.form)).map((form) => ({ form }));
    const periodic =
        elster && !elster.ust_va_befreit && dmsType === 'paperless' ? ustvaTargetsForYear(year, elster.period) : [];
    return [...periodic, ...annual];
}

export class BhSteuererklaerungView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuererklaerungView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'result',
                    'caption',
                    'verdict',
                    'way_out',
                    'failed_checks',
                    'topics',
                    'calculation',
                    'steps',
                ],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _result: BhSteuerErgebnisKarte;
    declare private _caption: Gtk.Label;
    declare private _verdict: Gtk.Label;
    declare private _way_out: Gtk.Label;
    declare private _failed_checks: Gtk.Label;
    declare private _topics: Adw.PreferencesGroup;
    declare private _calculation: Adw.PreferencesGroup;
    declare private _steps: Adw.Bin;

    private readonly token = new LoadToken();
    private readonly topicRows: GroupRows;
    private readonly calculationRows: GroupRows;

    constructor() {
        super();
        this.topicRows = new GroupRows(this._topics);
        this.calculationRows = new GroupRows(this._calculation);
    }

    reload(entity: AppEntity, year: number): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('The tax return could not be checked'),
            load: () => reads.steuererklaerung(entity, year),
            fill: ({ plan, checks }) => this.fill(plan, checks, entity, year),
        });
    }

    private fill(plan: TaxReturnPlan, checks: CrossCheckResult[], entity: AppEntity, year: number): void {
        const summary = summarizeCrossChecks(checks);
        const ready = plan.ready && summary.clean;
        this._result.set_visible(plan.summary !== undefined);
        if (plan.summary) this._result.fill(plan.summary);
        this.fillVerdict(plan, ready, summary);
        this._topics.set_visible(plan.est !== undefined);
        this.topicRows.clear();
        for (const theme of plan.est?.themes ?? []) this.topicRows.add(new BhEstThemaRow(theme));
        this._calculation.set_visible(plan.est !== undefined);
        this.calculationRows.clear();
        for (const line of plan.est?.waterfall ?? []) this.calculationRows.add(waterfallRow(line));
        this.fillSteps(plan, checks, summary, entity, year);
        if (process.env.STEUER_APP_DEBUG) {
            console.error(
                `[app] Steuererklärung ${plan.entityId} ${plan.year}: ${ready ? 'abgabebereit' : 'nicht bereit'}, ` +
                    `${plan.forms.filter((f) => f.canExport).length}/${plan.forms.length} Formulare exportierbar, ` +
                    `Querprüfungen ${summary.ok} ok · ${summary.warn} Warn · ${summary.error} Fehler`,
            );
        }
    }

    private fillVerdict({ year, forms, est }: TaxReturnPlan, ready: boolean, { error }: CrossCheckSummary): void {
        this._caption.set_label(fmt(_('Tax return {year}'), { year }));
        this._verdict.set_label(ready ? `✓ ${_('Ready to file')}` : `⚠ ${_('Not yet ready to file')}`);
        this._verdict.set_css_classes(['title-2', ready ? 'success' : error > 0 ? 'error' : 'warning']);
        // Only the income tax can be sent from here or as XML. The other annual forms have no XML import in
        // Mein ELSTER, so their check sheet is there to type off.
        this._way_out.set_label(
            est
                ? _(
                      'Estimate — check PDF + E10 XML; filing via ELSTER direct submission (release required) or web form',
                  )
                : fmt(_('{done}/{total} forms · check PDF as a template — type the figures into Mein ELSTER'), {
                      done: forms.filter((f) => f.canExport).length,
                      total: forms.length,
                  }),
        );
        this._failed_checks.set_visible(error > 0);
        this._failed_checks.set_label(
            `✗ ${fmt(
                _n(
                    '{n} cross-check with an error — resolve before filing.',
                    '{n} cross-checks with errors — resolve before filing.',
                    error,
                ),
                { n: error },
            )}`,
        );
    }

    private fillSteps(
        plan: TaxReturnPlan,
        checks: CrossCheckResult[],
        summary: CrossCheckSummary,
        entity: AppEntity,
        year: number,
    ): void {
        const checked = (step: WizardStep) => step.id === 'pruefung' && checks.length > 0;
        const tabs = new BhToggleTabs();
        plan.steps.forEach((step, i) => {
            const page = new BhSteuerSchritt();
            if (checked(step)) page.fillChecks(step, checks, summary);
            else if (step.id === 'formulare') page.fillForms(step, plan.forms, entity, year);
            else page.fill(step);
            if (step.id === 'zusammenfassung') {
                const targets = submissionTargets(plan, entity, year);
                if (targets.length > 0) page.append(new BhAbsendenSection(entity, year, targets));
            }
            // What the cross-checks found shows before the step is opened.
            const iconName = checked(step) ? CHECK_ICON[summary.status] : STEP_ICON[step.status];
            tabs.add(`s${i}`, step.tab ?? step.title, page, { iconName });
        });
        this._steps.set_child(tabs);
        const firstOpen = plan.steps.findIndex((s) => s.status !== 'ok' || (checked(s) && !summary.clean));
        if (firstOpen >= 0) tabs.select(`s${firstOpen}`);

        // Dev hook STEUER_APP_STEP=<id>: open that step, e.g. `zusammenfassung` for the submission.
        const wanted = process.env.STEUER_APP_STEP;
        if (!wanted) return;
        const index = plan.steps.findIndex((s) => s.id === wanted);
        if (index >= 0) tabs.select(`s${index}`);
        else
            console.error(
                `[app] STEUER_APP_STEP="${wanted}" unbekannt. Schritte: ${plan.steps.map((s) => s.id).join(', ')}`,
            );
    }
}

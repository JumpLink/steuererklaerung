/** <BhSteuerSchritt> — one step on the way to the return: what is open in it, and where that is settled. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { CrossCheckResult } from '../../../core/actions/elster/cross-checks.ts';
import type { CrossCheckSummary } from '../../../core/elster/cross-check-summary.ts';
import type { WizardFormPreview, WizardStep } from '../../../core/actions/elster/wizard.ts';
import type { AppEntity } from '../entities.ts';
import { _, fmt } from '../i18n.ts';
import type { NavViewId } from '../nav.ts';
import { BhGegenpruefungRow } from './gegenpruefung-row.ts';
import { BhTextRow } from './text-row.ts';
import { BhSchrittKnopf } from './schritt-knopf.ts';
import { BhSteuerFormularRow } from './steuer-formular-row.ts';
import Template from './steuer-schritt.blp?template';
import { markup } from './util.ts';

function verdict({ ok, warn, error }: CrossCheckSummary): string {
    const counts = fmt(_('{ok} ok · {warn} warning(s) · {error} error(s)'), { ok, warn, error });
    if (error > 0) return `${counts} — ${_('not ready to file until the errors are resolved.')}`;
    if (warn > 0) return `${counts} — ${_('check the warnings before filing.')}`;
    return `${counts} — ${_('no discrepancies found.')}`;
}

export class BhSteuerSchritt extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhSteuerSchritt',
                Template,
                InternalChildren: ['points', 'nothing_open', 'by_hand', 'ways'],
            },
            this,
        );
    }

    declare private _points: Adw.PreferencesGroup;
    declare private _nothing_open: Adw.ActionRow;
    declare private _by_hand: Adw.PreferencesGroup;
    declare private _ways: Gtk.Box;

    /** The points of the plan, as they are. */
    fill({ headline, details, actions = [] }: WizardStep): this {
        this._points.set_description(markup(headline ?? ''));
        for (const title of details) this._points.add(new BhTextRow(title));
        this._nothing_open.set_visible(details.length === 0);
        for (const { label, view } of actions) this._ways.append(new BhSchrittKnopf(label, view as NavViewId));
        this._ways.set_visible(actions.length > 0);
        return this;
    }

    /** The forms of the return instead of open points. */
    fillForms(step: WizardStep, forms: readonly WizardFormPreview[], entity: AppEntity, year: number): this {
        this.fill({ ...step, details: [] });
        this._nothing_open.set_visible(false);
        for (const form of forms) this._points.add(new BhSteuerFormularRow(form, entity, year));
        return this;
    }

    /** What the app checked itself, and below it what is left to the person. */
    fillChecks({ details }: WizardStep, checks: readonly CrossCheckResult[], summary: CrossCheckSummary): this {
        this._points.set_title(_('Cross-checks'));
        this._points.set_description(markup(verdict(summary)));
        for (const check of checks) this._points.add(new BhGegenpruefungRow(check));
        for (const title of details) this._by_hand.add(new BhTextRow(title));
        this._by_hand.set_visible(details.length > 0);
        return this;
    }
}

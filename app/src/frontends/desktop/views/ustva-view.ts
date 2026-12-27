/**
 * <BhUstvaView> — the VAT returns of the year: what to settle before filing, and one group per quarter
 * that has receipts. The figures come from the same aggregate as the file for Mein ELSTER.
 */

import Adw from '@girs/adw-1';
import type Gtk from '@girs/gtk-4.0';
import GObject from '@girs/gobject-2.0';

import Template from './ustva-view.blp?template';
import type { AppEntity } from '../entities.ts';
import { saveFileViaDialog } from './datei-oeffnen.ts';
import { clearChildren, LoadToken, loadIntoStack } from './util.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { BmfImportResult } from '../../../core/config/bmf-import.ts';
import type { UstvaYearQuarter as UstvaQuarter } from '../../../core/elster/ustva-aggregate.ts';
import { errorDialog } from './dialogs.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import { BhUstvaQuartal } from './ustva-quartal.ts';
import { vorAbgabeGroup } from './vor-abgabe-group.ts';

export class BhUstvaView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _before_filing: Adw.Bin;
    declare private _nothing: Adw.PreferencesGroup;
    declare private _quarters_box: Gtk.Box;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhUstvaView',
                Template,
                InternalChildren: ['stack', 'error_page', 'before_filing', 'nothing', 'quarters_box'],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private currentEntity: AppEntity | null = null;

    reload(entity: AppEntity, year: number): void {
        this.currentEntity = entity;
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('The USt-VA could not be calculated'),
            load: () =>
                Promise.all([
                    reads.ustva(entity, year),
                    // Fail-soft: a hint that cannot be computed must not hide the Voranmeldung itself.
                    reads.vorAbgabeHinweise(entity, year).catch(() => [] as YearHinweis[]),
                ]),
            fill: ([quarters, hinweise]) => {
                this.fill(quarters, year);
                const klaeren = vorAbgabeGroup(
                    this,
                    { entity, year, onChanged: () => this.reload(entity, year) },
                    hinweise,
                );
                this._before_filing.set_child(klaeren);
                this._before_filing.set_visible(klaeren != null);
            },
        });
    }

    private fill(quarters: UstvaQuarter[], year: number): void {
        const withData = quarters.filter(
            (q) => q.outgoing.length > 0 || q.incoming.length > 0 || (q.vorsteuerOhneZahlung?.length ?? 0) > 0,
        );

        this._nothing.set_visible(withData.length === 0);
        // markup-ok: numbers / catalogue text only
        this._nothing.set_title(`USt-VA ${year}`);
        this._quarters_box.set_visible(withData.length > 0);
        clearChildren(this._quarters_box);
        for (const q of withData) {
            this._quarters_box.append(
                new BhUstvaQuartal(q, year, {
                    save: () => void this.exportXml(q, year),
                    loadRates: () => this.loadBmfRates(year),
                }),
            );
        }

        if (process.env.STEUER_APP_DEBUG) {
            console.error(
                `[app] USt-VA ${year} ok: ${withData.length} Quartal(e) mit Daten ` +
                    `(${withData.map((q) => `Q${q.quarter}=${q.zahllast.toFixed(2)}€`).join(', ')})`,
            );
        }
    }

    /** Fetch + write the official rates, then reload so the export unblocks itself. */
    private async loadBmfRates(year: number): Promise<void> {
        try {
            const result = (await runAction('import_bmf_rates', { year }, { origin: 'desktop' })) as BmfImportResult;
            showToast(
                fmt(_('BMF rates {year} loaded: {added} new, {updated} updated ({currencies} currencies)'), {
                    year: result.year,
                    added: result.added,
                    updated: result.updated,
                    currencies: result.currencies.length,
                }),
                5,
            );
            const entity = this.currentEntity;
            if (entity) {
                // The rates change what the aggregate computes, not just this button's state.
                appSession().invalidate(entity.id, year);
                this.reload(entity, year);
            }
        } catch (err) {
            await errorDialog(this, _('The rates could not be loaded'), errorText(err));
        }
    }

    private async exportXml(q: UstvaQuarter, year: number): Promise<void> {
        const entity = this.currentEntity;
        if (!entity) return;
        try {
            const { filename, bytes } = await reads.ustvaQuarterXml(entity, year, q.quarter, q.aggregate);
            saveFileViaDialog(this, filename, bytes, `USt-VA Q${q.quarter} ${year} (XML)`);
        } catch (err) {
            await errorDialog(this, _('XML not available'), errorText(err));
        }
    }
}

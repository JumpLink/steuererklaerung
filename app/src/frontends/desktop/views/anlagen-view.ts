/**
 * <BhAnlagenView> — the "Anlagen" tab (Anlageverzeichnis / Anlage AVEÜR) in the tax hub.
 *
 * Per asset the year's linear AfA and the Restbuchwert, movable ones and buildings apart. The
 * computation is pure and synchronous — the same {@link computeAfa} core as the EÜR, no document store —
 * so there is no loading page. Recording an asset goes through the same path as the settings.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { mayRun } from '../../../core/config/abilities.ts';
import { type Anlagegut, computeAfa } from '../../../core/elster/afa.ts';
import { eur } from '../../../core/lib/format.ts';
import { type ElsterAnlagegut, type ElsterConfig, loadElster } from '../data/settings.ts';
import type { AppEntity } from '../entities.ts';
import { _, fmt } from '../i18n.ts';
import './amount-row.ts';
import type { BhAmountRow } from './amount-row.ts';
import { BhAnlagegutErfassenDialog } from './anlagegut-erfassen-dialog.ts';
import './anlagen-klasse.ts';
import type { BhAnlagenKlasse } from './anlagen-klasse.ts';
import Template from './anlagen-view.blp?template';

/**
 * Map the config Anlagegut (snake_case) to the AfA engine's camelCase shape. Kept local (mirrors the
 * mappers in the EÜR/XML builders) so the view needn't pull the Paperless-heavy actions module just
 * for a pure field rename.
 */
function toAnlagegut(a: ElsterAnlagegut): Anlagegut {
    return {
        id: a.id,
        bezeichnung: a.bezeichnung,
        anschaffung: a.anschaffung,
        ahk: a.ahk,
        nutzungsdauerJahre: a.nutzungsdauer_jahre,
        restbuchwertAnfang: a.restbuchwert_anfang,
        erinnerungswert: a.erinnerungswert,
        art: a.art,
    };
}

export class BhAnlagenView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAnlagenView',
                Template,
                InternalChildren: [
                    'record',
                    'record_first',
                    'stack',
                    'summary',
                    'total_afa',
                    'total_value',
                    'movable',
                    'buildings',
                    'empty_page',
                    'no_config_page',
                ],
            },
            this,
        );
    }

    declare private _record: Gtk.Button;
    declare private _record_first: Gtk.Button;
    declare private _stack: Gtk.Stack;
    declare private _summary: Adw.PreferencesGroup;
    declare private _total_afa: BhAmountRow;
    declare private _total_value: BhAmountRow;
    declare private _movable: BhAnlagenKlasse;
    declare private _buildings: BhAnlagenKlasse;
    declare private _empty_page: Adw.StatusPage;
    declare private _no_config_page: Adw.StatusPage;
    private entity?: AppEntity;
    private year = 0;

    constructor() {
        super();
        for (const button of [this._record, this._record_first]) button.set_visible(mayRun('append_anlagegut'));
        this._no_config_page.set_description(
            [
                _('The asset register belongs to the Anlage AVEÜR (EÜR/business entities only).'),
                _('No ELSTER configuration is stored for this entity.'),
            ].join(' '),
        );
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        // `loadElster` throws for a business entity without an ELSTER configuration.
        let config: ElsterConfig;
        try {
            config = loadElster(entity);
        } catch {
            this._stack.set_visible_child_name('no-config');
            return;
        }
        this.fill(config);
    }

    private fill(config: ElsterConfig): void {
        const { year } = this;
        const list = config.adjustments?.anlageverzeichnis ?? [];
        const result = computeAfa(list.map(toAnlagegut), year, config.business_end_date);
        this._stack.set_visible_child_name(result.assets.length ? 'content' : 'empty');
        this._empty_page.set_description(
            [
                fmt(_('No asset is recorded in the asset register for {year}.'), { year }),
                _('Record a depreciable asset (AHK, useful life) for the Anlage AVEÜR.'),
            ].join(' '),
        );
        this._summary.set_title(fmt(_('Asset register {year}'), { year }));
        // A cessation of business depreciates pro rata temporis; said here, a low sum reads right.
        const partial = result.assets.some((a) => a.months < 12);
        const subtitle = partial ? _('pro rata until business cessation') : '';
        this._total_afa.fill({ subtitle }, eur(result.totalAfa), 'heading');
        this._total_value.fill({}, eur(result.restbuchwertEnde), 'heading');
        const bookings = new Map(list.map((a) => [a.id, a.buchung_ids ?? []]));
        this._movable.fill(result, 'beweglich', bookings);
        this._buildings.fill(result, 'gebaeude', bookings);
        if (process.env.STEUER_APP_DEBUG)
            console.error(
                `[app] Anlagen ${year} ok: ${result.assets.length} Anlagegut/-güter, ` +
                    `Σ AfA ${result.totalAfa.toFixed(2)}€, Σ RBW ${result.restbuchwertEnde.toFixed(2)}€`,
            );
    }

    private _onErfassen(): void {
        if (!this.entity) return;
        new BhAnlagegutErfassenDialog(this.entity, null, (updated) => this.fill(updated)).present(this);
    }
}

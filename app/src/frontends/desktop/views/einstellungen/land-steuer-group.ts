/**
 * <BhLandSteuerGroup> — Einstellungen: the country of an entity and its German tax features (ADR 0001).
 *
 * The switch hides views, it never deletes data: the `elster` section stays in the manifest and
 * categorisation keeps reading it. A field that equals its default is dropped, so switching back restores
 * the manifest byte for byte. Turning the features off still asks first, because the Tax area, its figures
 * and the deadlines vanish at once.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { runAction } from '../../../../core/commands/catalog/run.ts';
import type { TaxModuleId } from '../../../../core/config/index.ts';
import { countryOf, OTHER_COUNTRY } from '../../../../core/countries/index.ts';
import type { AppEntity } from '../../entities.ts';
import { _ } from '../../i18n.ts';
import { confirmDialog } from '../dialogs.ts';
import { markup } from '../util.ts';
import Template from './land-steuer-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

interface Choice {
    country: string;
    taxModule: TaxModuleId;
}

const GERMANY = 0;
const OTHER = 1;

export class BhLandSteuerGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhLandSteuerGroup', Template, InternalChildren: ['country', 'tax'] }, this);
    }

    declare private _country: Adw.ComboRow;
    declare private _tax: Adw.SwitchRow;

    private filling = false;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
    ) {
        super();
        this.set_title(markup(_('Country & taxes')));
        this.showStored();
    }

    private showStored(): void {
        const german = countryOf(this.entity) === 'DE';
        this.filling = true;
        this._country.set_selected(german ? GERMANY : OTHER);
        this._tax.set_active(this.entity.taxModule === 'de');
        this._tax.set_sensitive(german);
        this.filling = false;
    }

    private _onCountry(): void {
        if (this.filling) return;
        const german = this._country.get_selected() === GERMANY;
        this._tax.set_sensitive(german);
        void this.apply(german ? { country: 'DE', taxModule: 'de' } : { country: OTHER_COUNTRY, taxModule: 'none' });
    }

    private _onTax(): void {
        if (this.filling) return;
        void this.apply({ country: 'DE', taxModule: this._tax.get_active() ? 'de' : 'none' });
    }

    private async apply(choice: Choice): Promise<void> {
        const turnsOff = choice.taxModule === 'none' && this.entity.taxModule !== 'none';
        if (turnsOff && !(await this.confirmTaxOff())) {
            this.showStored();
            return;
        }
        this.settings.saveWith(
            async () => {
                await runAction('save_entity_country', { entityId: this.entity.id, ...choice }, { origin: 'desktop' });
                // The sidebar, the figures and the deadlines are all built from what the entity can do.
                this.activate_action('win.workspace-changed', null);
            },
            { clearCache: true },
        );
    }

    private confirmTaxOff(): Promise<boolean> {
        return confirmDialog(this, {
            heading: _('Turn off German tax features?'),
            body: _(
                'Tax views will be hidden; your data stays. Bookings, categories, receipts, invoices and ' +
                    'the bookkeeping reports keep working, and you can turn the features back on here at any time.',
            ),
            confirmLabel: _('Turn off'),
            destructive: true,
        });
    }
}

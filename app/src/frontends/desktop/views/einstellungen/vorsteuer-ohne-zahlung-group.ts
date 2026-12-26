/**
 * <BhVorsteuerOhneZahlungGroup> — Einstellungen: incoming invoices settled by Verrechnung (e.g. a
 * Sachwertabfindung), which no bank payment backs and the USt-VA / USt-Jahr therefore never see.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mutateElster, type ElsterConfig, type ElsterVorsteuerOhneZahlung } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import Template from './vorsteuer-ohne-zahlung-group.blp?template';
import { PostenListe } from './posten-liste.ts';
import type { SettingsHost } from './settings-host.ts';
import { BhVorsteuerOhneZahlungRow } from './vorsteuer-ohne-zahlung-row.ts';

export class BhVorsteuerOhneZahlungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhVorsteuerOhneZahlungGroup',
                Template,
                InternalChildren: ['add'],
            },
            this,
        );
    }

    declare private _add: Adw.ButtonRow;

    private readonly list: PostenListe<ElsterVorsteuerOhneZahlung>;

    constructor(settings: SettingsHost, entity: AppEntity, elster: ElsterConfig) {
        super();
        this.list = new PostenListe(
            this,
            this._add,
            () => new BhVorsteuerOhneZahlungRow(),
            (next) =>
                settings.saveWith(() => mutateElster(entity, { adjustments: { vorsteuer_ohne_zahlung: next } }), {
                    clearCache: true,
                }),
        );
        this.list.fill(elster.adjustments?.vorsteuer_ohne_zahlung ?? []);
    }

    private _onAdd(): void {
        this.list.addNew({ datum: new Date().toISOString().slice(0, 10), bezeichnung: '', netto: 0, vorsteuer: 0 });
    }
}

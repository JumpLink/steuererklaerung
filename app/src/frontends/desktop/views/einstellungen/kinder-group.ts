/**
 * <BhKinderGroup> — Einstellungen: the children (Anlage Kind).
 *
 * Children are not a detail of the computation: each carries a Kinderfreibetrag, a Kindergeld claim
 * set against it, and possibly Schulgeld and Betreuungskosten. Leaving them out moves the assessed
 * tax by four figures.
 *
 * They were nonetheless the one input of the private return with no way in. The §24b group already
 * READS `est.kinder` to fill its "Kind (Grundbetrag)" chooser — and that chooser was empty for
 * everybody, forever, because nothing wrote the list.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../../core/commands/catalog/run.ts';
import { kindKey, type EstKind } from '../../../../core/config/schema/est.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import { BhEintragRow } from './eintrag-row.ts';
import { BhKindDialog } from './kind-dialog.ts';
import Template from './kinder-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

export class BhKinderGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhKinderGroup', Template, InternalChildren: ['add'] }, this);
    }

    declare private _add: Adw.ActionRow;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly opener: Gtk.Widget,
        children: readonly EstKind[],
    ) {
        super();
        this.remove(this._add);
        for (const kind of children) this.add(this.kindRow(kind));
        this.add(this._add);
    }

    private kindRow(kind: EstKind): BhEintragRow {
        const { year } = this;
        const jahr = kind.jahre?.find((j) => j.jahr === year);
        const parts = [
            kind.geburtsdatum,
            kind.idnr ? fmt(_('IdNr {id}'), { id: kind.idnr }) : _('no IdNr'),
            jahr
                ? fmt(_('Kindergeld {year}: {amount} €'), { year, amount: jahr.kindergeld_anspruch })
                : fmt(_('no details for {year}'), { year }),
        ];
        return new BhEintragRow().fill(
            { title: [kind.vorname, kind.nachname].filter(Boolean).join(' '), subtitle: parts.join(' · ') },
            { tooltip: _('Edit child'), run: () => this.edit(kind) },
            {
                tooltip: _('Remove child — changes the tax calculation for the year'),
                run: () => this.removeKind(kind),
            },
        );
    }

    private edit(kind: EstKind | null): void {
        new BhKindDialog(this.settings, this.entity, this.year, kind).present(this.opener);
    }

    private removeKind(kind: EstKind): void {
        this.settings.saveWith(
            () => runAction('remove_kind', { entityId: this.entity.id, key: kindKey(kind) }, { origin: 'desktop' }),
            { clearCache: true, reload: true },
        );
    }

    private _onAdd(): void {
        this.edit(null);
    }
}

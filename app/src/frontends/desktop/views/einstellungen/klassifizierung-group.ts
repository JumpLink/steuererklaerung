/**
 * <BhKlassifizierungGroup> — Einstellungen — Klassifizierungsregeln: the counterparty knowledge that classifies a booking
 * without a receipt, and therefore without an AI.
 *
 * The block was writable by hand and by an agent, and by nothing else. That made the app's central
 * claim — usable without AI — false in the one place it mattered most: a person could reclassify
 * one booking at a time forever without the program ever learning anything.
 *
 * Editing is per list, in a dialog rather than inline. A `Adw.EntryRow` per needle inside the
 * settings page would put fifty rows between two unrelated settings, and these lists are read
 * rarely and changed rarely — the settings page shows what is configured and how many, the dialog
 * does the work.
 *
 * ⚠ Removing a needle re-classifies the bookings it used to catch, and thus the EÜR of a year that
 * may already be filed. The dialog says so where the deletion happens, not in a manual.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import {
    needleListMeta,
    loadClassificationRules,
    type ClassificationRules,
    type NeedleList,
} from '../../../../core/actions/classification-rules.ts';
import { loadDokumentRegeln } from '../../../../core/actions/dokumentregeln.ts';
import { runAction } from '../../../../core/commands/catalog/run.ts';
import type { AppEntity } from '../../entities.ts';
import { errorText } from '../../error-text.ts';
import { _, fmt } from '../../i18n.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import { BhBearbeitenRow } from './bearbeiten-row.ts';
import { BhBelegregelGroup } from './belegregel-group.ts';
import Template from './klassifizierung-group.blp?template';
import { BhLieferantenregelGroup } from './lieferantenregel-group.ts';
import { BhRegelnDialog, type RegelEintrag, type RegelnWords } from './regeln-dialog.ts';
import type { SettingsHost } from './settings-host.ts';
import { BhSuchtextRow } from './suchtext-row.ts';

/** One list of rules: what the settings page says about it, and how it is edited and saved. */
interface Regelliste<T> extends RegelnWords {
    /** What the page says instead of the first rules when there are none. */
    empty: string;
    values: readonly T[];
    preview: (value: T) => string;
    create: () => RegelEintrag<T>;
    save: (next: T[]) => Promise<unknown>;
    /** The rules decide how bookings are classified, so the figures change with them. */
    changesFigures: boolean;
}

export class BhKlassifizierungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhKlassifizierungGroup', Template, InternalChildren: ['help'] }, this);
    }

    declare private _help: BhGlossaryHelp;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        private readonly opener: Gtk.Widget,
    ) {
        super();
        this._help.explain('klassifizierung');
        try {
            const rules = loadClassificationRules(entity.id);
            this.addNeedleLists(rules);
            this.addSupplierRules(rules);
        } catch (err) {
            settings.banner(fmt(_('Could not read the classification rules: {error}'), { error: errorText(err) }));
            return;
        }
        // Dokumentregeln (Idee 11) belong to the built-in DMS; Paperless does its own matching.
        if (entity.dmsType === 'builtin') this.addReceiptRules();
    }

    private addNeedleLists(rules: ClassificationRules): void {
        for (const [list, meta] of Object.entries(needleListMeta()) as Array<[NeedleList, RegelnWords]>)
            this.addList({
                title: meta.title,
                description: meta.description,
                empty: meta.description,
                add: _('Add line'),
                values: rules.lists[list],
                preview: (text) => text,
                create: () => new BhSuchtextRow(),
                save: (entries) => this.run('save_needle_list', { list, entries }),
                changesFigures: true,
            });
    }

    private addSupplierRules(rules: ClassificationRules): void {
        this.addList({
            title: _('Supplier → category'),
            description: _(
                'These rules take effect BEFORE the built-in keyword list — so your own rule wins ' +
                    'over a general keyword that would catch the same text.',
            ),
            empty: _('Your own rules, which take effect before the built-in keyword list.'),
            add: _('Add rule'),
            values: rules.aufwandRegeln,
            preview: (rule) => `${rule.muster} → ${rule.kategorie}`,
            create: () => new BhLieferantenregelGroup(),
            save: (next) => this.run('save_aufwand_regeln', { rules: next }),
            changesFigures: true,
        });
    }

    private addReceiptRules(): void {
        this.addList({
            title: _('Receipt → document type, category'),
            description: _(
                'When a receipt is added, the first matching rule fills what is still empty — before the AI. ' +
                    'Removing a rule changes no existing receipt.',
            ),
            empty: _(
                'Created with „Als Regel merken" in the receipt dialog; they take effect when a receipt is added, before any AI.',
            ),
            add: _('Add rule'),
            values: this.loadReceiptRules(),
            preview: (rule) => rule.muster,
            create: () => new BhBelegregelGroup(),
            save: (next) => this.run('save_document_rules', { rules: next }),
            changesFigures: false,
        });
    }

    private loadReceiptRules(): ReturnType<typeof loadDokumentRegeln> {
        try {
            return loadDokumentRegeln(this.entity.id);
        } catch (err) {
            this.settings.banner(fmt(_('Could not read the document rules: {error}'), { error: errorText(err) }));
            return [];
        }
    }

    /** One row: how many rules there are, the first two of them, and the editor behind "Edit". */
    private addList<T>(list: Regelliste<T>): void {
        const { values } = list;
        const first = values.slice(0, 2).map(list.preview).join(' · ');
        const subtitle = values.length ? `${values.length} × · ${first}${values.length > 2 ? ' …' : ''}` : list.empty;
        const row = new BhBearbeitenRow().fill(list.title, subtitle, () => {
            new BhRegelnDialog(list, values, list.create, (next) =>
                this.settings.saveWith(() => list.save(next), { clearCache: list.changesFigures, reload: true }),
            ).present(this.opener);
        });
        this.add(row);
    }

    private run(action: string, input: Record<string, unknown>): Promise<unknown> {
        return runAction(action, { entityId: this.entity.id, ...input }, { origin: 'desktop' });
    }
}

/**
 * <BhMailVorlagenGroup> — Einstellungen → Anbindungen → E-Mail-Vorlagen: the named subject + text
 * templates an entity mails its invoices with ("Hosting", "Dienstleistung"), each with an optional Sie
 * variant, and which one is the entity's default. A contract or project may name another one; the send
 * dialog can switch.
 *
 * The whole list is written at once (replace, not patch), so the manifest never holds a half-edited
 * template.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { MailTemplate } from '../../../../core/config/index.ts';
import { loadInvoicing, saveInvoicing } from '../../data/settings.ts';
import type { AppEntity } from '../../entities.ts';
import { _, fmt } from '../../i18n.ts';
import { confirmDialog } from '../dialogs.ts';
import { BhEintragRow } from './eintrag-row.ts';
import { BhMailVorlageDialog } from './mail-vorlage-dialog.ts';
import Template from './mail-vorlagen-group.blp?template';
import type { SettingsHost } from './settings-host.ts';

const slug = (name: string, taken: readonly string[]): string => {
    const base =
        name
            .toLowerCase()
            .replace(/ä/g, 'ae')
            .replace(/ö/g, 'oe')
            .replace(/ü/g, 'ue')
            .replace(/ß/g, 'ss')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'vorlage';
    let id = base;
    for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
    return id;
};

export class BhMailVorlagenGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhMailVorlagenGroup',
                Template,
                InternalChildren: ['default_template', 'names', 'add'],
            },
            this,
        );
    }

    declare private _default_template: Adw.ComboRow;
    declare private _names: Gtk.StringList;
    declare private _add: Adw.ButtonRow;

    private readonly templates: readonly MailTemplate[];
    private readonly defaultId: string;
    private filling = true;

    constructor(
        private readonly settings: SettingsHost,
        private readonly entity: AppEntity,
        private readonly opener: Gtk.Widget,
    ) {
        super();
        const invoicing = loadInvoicing(entity);
        this.templates = invoicing.mailTemplates;
        this.defaultId = invoicing.defaultMailTemplate ?? '';
        this.remove(this._add);
        for (const template of this.templates) {
            this._names.append(template.name);
            this.add(this.templateRow(template));
        }
        this.add(this._add);
        this._default_template.set_visible(this.templates.length > 0);
        this._default_template.set_selected(this.templates.findIndex((t) => t.id === this.defaultId) + 1);
        this.filling = false;
    }

    private templateRow(template: MailTemplate): BhEintragRow {
        return new BhEintragRow().fill(
            { title: template.name, subtitle: template.subject },
            { tooltip: _('Edit template'), run: () => this.edit(template) },
            { tooltip: _('Delete template'), run: () => void this.removeTemplate(template) },
        );
    }

    private persist(next: readonly MailTemplate[], defaultId = this.defaultId): void {
        this.settings.saveWith(
            () =>
                saveInvoicing(this.entity, {
                    type: loadInvoicing(this.entity).type,
                    mailTemplates: [...next],
                    defaultMailTemplate: next.some((t) => t.id === defaultId) ? defaultId : '',
                }),
            { reload: true },
        );
    }

    private edit(template: MailTemplate): void {
        new BhMailVorlageDialog(template, (edited) => {
            this.persist(this.templates.map((t) => (t.id === template.id ? { id: t.id, ...edited } : t)));
        }).present(this.opener);
    }

    private async removeTemplate(template: MailTemplate): Promise<void> {
        const ok = await confirmDialog(this.opener, {
            heading: fmt(_('Delete the template „{name}“?'), { name: template.name }),
            body: _('Contracts and projects naming it fall back to the next level.'),
            confirmLabel: _('Delete'),
            destructive: true,
        });
        if (ok) this.persist(this.templates.filter((t) => t.id !== template.id));
    }

    private _onDefault(): void {
        if (this.filling || this.settings.isFilling()) return;
        this.persist(this.templates, this.templates[this._default_template.get_selected() - 1]?.id ?? '');
    }

    private _onAdd(): void {
        new BhMailVorlageDialog(null, (created) => {
            const taken = this.templates.map((t) => t.id);
            this.persist([...this.templates, { id: slug(created.name, taken), ...created }]);
        }).present(this.opener);
    }
}

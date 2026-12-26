/** <BhRechnungProjektGroup> — the project an invoice counts toward: where that comes from, and how to change it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { listProjects } from '../../../core/actions/projects.ts';
import { rechnungProjektAnsicht, type RechnungProjektAnsicht } from '../../../core/actions/rechnung-projekt.ts';
import { clearInvoiceProject, setInvoiceProject } from '../data/outgoing-invoices.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { BhAuswahlDialog } from './auswahl-dialog.ts';
import { errorDialog } from './dialogs.ts';
import Template from './rechnung-projekt-group.blp?template';

function sourceText({ direkt, ueberZeiten }: RechnungProjektAnsicht): string {
    if (direkt) return fmt(_('{name} · assigned directly'), { name: direkt.name });
    if (ueberZeiten.length)
        return fmt(_('{names} · via time entries'), { names: ueberZeiten.map((project) => project.name).join(', ') });
    return _('No project');
}

export class BhRechnungProjektGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungProjektGroup',
                Template,
                InternalChildren: ['project', 'assign', 'remove_assignment'],
            },
            this,
        );
    }

    declare private _project: Adw.ActionRow;
    declare private _assign: Gtk.Button;
    declare private _remove_assignment: Gtk.Button;

    private entityId = '';
    private invoiceId = '';
    private narrowSource: Gtk.Widget = this;
    private onChanged: () => void = () => {};

    load(entityId: string, invoiceId: string, narrowSource: Gtk.Widget, onChanged: () => void): void {
        this.entityId = entityId;
        this.invoiceId = invoiceId;
        this.narrowSource = narrowSource;
        this.onChanged = onChanged;
        this.showProject();
    }

    private showProject(): void {
        const project = rechnungProjektAnsicht(this.entityId, this.invoiceId);
        this._project.set_subtitle(sourceText(project));
        this._assign.set_label(project.direkt ? _('Change …') : _('Assign …'));
        this._assign.set_sensitive(listProjects(this.entityId).length > 0);
        this._remove_assignment.set_visible(project.direkt != null);
        this._remove_assignment.set_tooltip_text(project.danach);
    }

    private _onAssign(): void {
        new BhAuswahlDialog().openOver(
            this,
            {
                title: _('Choose project'),
                empty: _('No projects yet.'),
                items: listProjects(this.entityId),
                words: ({ name }) => ({
                    title: name,
                    subtitle: _('The invoice counts toward this project with its full net amount.'),
                }),
                pick: ({ id, name }) =>
                    void this.change(async () => {
                        await setInvoiceProject(this.entityId, this.invoiceId, id, 'app');
                        return fmt(_('Invoice now belongs to “{name}”'), { name });
                    }),
            },
            this.narrowSource,
        );
    }

    private _onRemove(): void {
        const then = this._remove_assignment.get_tooltip_text();
        void this.change(async () => {
            await clearInvoiceProject(this.entityId, this.invoiceId, 'app');
            return then ?? _('Assignment removed');
        });
    }

    /** `write` answers what to tell the person. */
    private async change(write: () => Promise<string>): Promise<void> {
        try {
            showToast(await write());
            this.showProject();
            this.onChanged();
        } catch (err) {
            await errorDialog(this, _('Could not assign'), errorText(err));
        }
    }
}

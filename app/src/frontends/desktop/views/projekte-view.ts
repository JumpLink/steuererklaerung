/**
 * <BhProjekteView> — the projects: how many, and one row per project with what it brought this year.
 *
 * A project joins a customer, their domains and the person the cover letters address to the recurring
 * invoices that belong together. A row opens the project's result, costs and rules, and from there the
 * form. A project with a contract cannot be deleted; the action refuses it.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';
import { contactDisplayName } from '@steuererklaerung/store';

import { eur } from '../../../core/lib/format.ts';
import { loadProjektAnsicht, type ProjektAnsicht } from '../../../core/presenters/projekt.ts';
import { loadProjectsData, type Project, type ProjectsData, removeProject } from '../data/projects.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, _n, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import type { ViewAction } from '../view.ts';
import { hideOnPhone } from '../widgets/responsive.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { type BhErklaerungRow, foldOnPhone } from './erklaerung-row.ts';
import './leer-hinweis.ts';
import type { BhLeerHinweis } from './leer-hinweis.ts';
import { BhProjektDetailDialog } from './projekt-detail-dialog.ts';
import { BhProjektFormDialog } from './projekt-form-dialog.ts';
import { BhProjektRow } from './projekt-row.ts';
import Template from './projekte-view.blp?template';
import { GroupRows, LoadToken, loadIntoStack } from './util.ts';

export class BhProjekteView extends Adw.Bin {
    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _summary_group: Adw.PreferencesGroup;
    declare private _explanation: BhErklaerungRow;
    declare private _count: Adw.ActionRow;
    declare private _list_group: Adw.PreferencesGroup;
    declare private _add_button: Gtk.Button;
    declare private _nothing_yet: BhLeerHinweis;

    static {
        GObject.registerClass(
            {
                GTypeName: 'BhProjekteView',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'summary_group',
                    'explanation',
                    'count',
                    'list_group',
                    'add_button',
                    'nothing_yet',
                ],
            },
            this,
        );
    }

    private readonly token = new LoadToken();
    private readonly list: GroupRows;
    private entity: AppEntity | null = null;
    private year = new Date().getFullYear();
    private data: ProjectsData | null = null;

    constructor() {
        super();
        this.list = new GroupRows(this._list_group);
        foldOnPhone(this._summary_group, this._explanation);
        hideOnPhone(this._add_button);
    }

    /** `Add a project` lives in the content header bar on a phone. */
    headerActions(): ViewAction[] {
        return [{ label: _('Add a project'), primary: true, run: () => this.openForm(null) }];
    }

    reload(entity: AppEntity, year: number): void {
        this.entity = entity;
        this.year = year;
        this.load(entity);
    }

    private load(entity: AppEntity): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Projects could not be loaded'),
            load: async () => ({
                data: loadProjectsData(entity.id),
                // The result needs the year's EÜR; a project list must not fail with it.
                ansicht: await loadProjektAnsicht(appSession(), entity, this.year).catch((err: unknown) => {
                    console.error(`[app] Projektergebnis: ${err instanceof Error ? err.message : err}`);
                    return null;
                }),
            }),
            fill: ({ data, ansicht }) => this.fill(data, ansicht),
        });
    }

    /** Re-read + re-render after a write. No-op before the first load. */
    private refresh(): void {
        if (this.entity) this.load(this.entity);
    }

    private fill(data: ProjectsData, ansicht: ProjektAnsicht | null): void {
        this.data = data;
        const contracts = [...data.schedulesByProject.values()].reduce((sum, ids) => sum + ids.length, 0);
        this._count.set_title(fmt(_('{n} in total'), { n: data.projects.length }));
        this._count.set_subtitle(fmt(_('{n} assigned recurring invoices'), { n: contracts }));
        this.list.fill(
            data.projects.map(
                (p) =>
                    new BhProjektRow(p, this.factsOf(p, data, ansicht), {
                        open: () => this.openDetail(p),
                        remove: () => void this.askDelete(p),
                    }),
            ),
        );
        this._nothing_yet.set_visible(data.projects.length === 0);
    }

    private factsOf(p: Project, data: ProjectsData, ansicht: ProjektAnsicht | null): string[] {
        const customer = data.contacts.find((c) => c.id === p.contactId);
        const contracts = data.schedulesByProject.get(p.id)?.length ?? 0;
        const result = ansicht?.projekte.find((x) => x.projectId === p.id);
        const facts = [
            customer ? contactDisplayName(customer) : fmt(_('Contact {id} is missing'), { id: p.contactId }),
        ];
        if (p.domains.length) facts.push(p.domains.join(', '));
        if (contracts) facts.push(fmt(_n('{n} invoice', '{n} invoices', contracts), { n: contracts }));
        if (result && (result.umsatz !== 0 || result.kosten !== 0))
            facts.push(fmt(_('Result {year}: {amount}'), { year: this.year, amount: eur(result.ergebnis) }));
        return facts;
    }

    private _onAdd(): void {
        this.openForm(null);
    }

    /** Open the project detail (result, costs, rules); its „Bearbeiten“ opens the form. */
    private openDetail(p: Project): void {
        if (!this.entity) return;
        new BhProjektDetailDialog().openOver(this, this.entity, this.year, p.id, {
            onEdit: () => this.openForm(p),
            onChanged: () => this.refresh(),
        });
    }

    /** Open the create/edit form; refresh the list on save. */
    private openForm(p: Project | null): void {
        if (!this.entity || !this.data) return;
        new BhProjektFormDialog().openOver(this, this.entity, this.data.contacts, p, () => this.refresh());
    }

    private async askDelete(p: Project): Promise<void> {
        if (!this.entity) return;
        const ok = await confirmDialog(this, {
            heading: _('Delete project'),
            body: fmt(_('Really delete “{name}”? Times already recorded keep their name.'), { name: p.name }),
            confirmLabel: _('Delete'),
            destructive: true,
        });
        if (!ok) return;
        try {
            await removeProject(this.entity.id, p.id);
            showToast(_('Project deleted'));
            this.refresh();
        } catch (err) {
            await errorDialog(this, _('Deleting failed'), errorText(err));
        }
    }
}

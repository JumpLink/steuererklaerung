/**
 * <BhZeitProjektDialog> — puts one tracked entry on a project, or takes it off one.
 *
 * Only the choice lives here. Which projects are offered (the customer's own, or all while the
 * entry has none) and what a choice means for the entry is core's (`projectsForContact`,
 * `assignTimeProject`); the confirm callback hands the chosen id back, `null` for "kein Projekt".
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { Project } from '../../../core/config/index.ts';
import { _ } from '../i18n.ts';
import { markup } from './util.ts';
import Template from './zeit-projekt-dialog.blp?template';

export interface ZeitProjektDialogInit {
    /** What the entry says now, for the heading. */
    title: string;
    /** The projects to choose from, already narrowed to the entry's customer. */
    projects: readonly Project[];
    /** The entry's current project id, or null. */
    current: string | null;
    /** The chosen project id, or null for "kein Projekt". May be async (the write is a command). */
    onConfirm: (projectId: string | null) => void | Promise<void>;
}

export class BhZeitProjektDialog extends Adw.PreferencesDialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhZeitProjektDialog', Template, InternalChildren: ['entry', 'project'] },
            this,
        );
    }

    declare private _entry: Adw.PreferencesGroup;
    declare private _project: Adw.ComboRow;

    constructor(private readonly init: ZeitProjektDialogInit) {
        super();
        const { projects, current } = init;
        this._entry.set_title(markup(init.title));
        this._project.set_subtitle(projects.length ? '' : _('No project for this customer yet (Projects view)'));
        this._project.set_model(Gtk.StringList.new([_('— no project —'), ...projects.map((p) => p.name)]));
        this._project.set_selected(projects.findIndex((p) => p.id === current) + 1);
    }

    private _onSave(): void {
        const picked = this.init.projects[this._project.get_selected() - 1];
        this.close();
        void Promise.resolve(this.init.onConfirm(picked?.id ?? null));
    }
}

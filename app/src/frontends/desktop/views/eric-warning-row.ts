/**
 * <BhEricWarningRow> — says that an ERiC may be too old for what is about to be sent. It is a hint:
 * nothing here blocks a send, ELSTER and ERiC decide that. An official build points at the app update
 * (it carries ERiC), a self-provided runtime at ELSTER's download page.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { ERIC_DOWNLOAD_URL, ericWarningText, type EricWarning } from '../../../core/actions/elster/eric-warnings.ts';
import { _ } from '../i18n.ts';
import Template from './eric-warning-row.blp?template';

/** The text of one warning, with where to get a current ERiC. */
export function ericWarningMessage(w: EricWarning, bundled: boolean): string {
    if (!bundled || (w.kind === 'missing-plugin' && w.upcoming)) return ericWarningText(w);
    return `${ericWarningText(w)} ${_('Update the app to get the current ERiC.')}`;
}

/** The row title: a year ELSTER has not shipped yet is not a broken install. */
function ericWarningTitle(w: EricWarning): string {
    if (w.kind === 'outdated') return _('ERiC is out of date');
    return w.upcoming ? _('Check not available yet') : _('Check plugin missing');
}

export class BhEricWarningRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhEricWarningRow', Template, InternalChildren: ['download'] }, this);
    }

    declare private _download: Gtk.LinkButton;

    constructor() {
        super();
        this._download.set_uri(ERIC_DOWNLOAD_URL);
    }

    fill(warning: EricWarning, bundled: boolean): this {
        this.set_title(ericWarningTitle(warning));
        this.set_subtitle(ericWarningMessage(warning, bundled));
        this._download.set_visible(!bundled);
        return this;
    }
}

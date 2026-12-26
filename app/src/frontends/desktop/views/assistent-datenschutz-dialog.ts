/** <BhAssistentDatenschutzDialog> — what the assistant sends, to whom, and what stays here. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './assistent-datenschutz-dialog.blp?template';
import { localizedSitePageUrl } from './support-dialog.ts';

export class BhAssistentDatenschutzDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhAssistentDatenschutzDialog', Template, InternalChildren: ['policy'] },
            this,
        );
    }

    declare private _policy: Gtk.LinkButton;

    constructor() {
        super();
        this._policy.set_uri(localizedSitePageUrl('privacy'));
    }
}

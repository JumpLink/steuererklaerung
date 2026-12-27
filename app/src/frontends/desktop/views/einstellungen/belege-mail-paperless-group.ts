/** <BhBelegeMailPaperlessGroup> — Einstellungen: with Paperless, receipts from mail are set up there. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { paperlessMailHint } from '../../../../core/mail-eingang/paperless-hinweis.ts';
import '../../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../../widgets/glossary-help.ts';
import Template from './belege-mail-paperless-group.blp?template';

export class BhBelegeMailPaperlessGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            { GTypeName: 'BhBelegeMailPaperlessGroup', Template, InternalChildren: ['help', 'hint'] },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _hint: Adw.ActionRow;

    constructor() {
        super();
        this._help.explain('belege-aus-mail');
        this._hint.set_subtitle(paperlessMailHint());
    }
}

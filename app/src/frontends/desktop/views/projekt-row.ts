/** <BhProjektRow> — one project: whose it is, what belongs to it, and what it brought this year. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { Project } from '../data/projects.ts';
import { _, fmt } from '../i18n.ts';
import { onNarrow } from '../widgets/narrow.ts';
import { phoneSubtitleLines } from '../widgets/phone-rules.ts';
import { phoneRowActions } from '../widgets/responsive.ts';
import Template from './projekt-row.blp?template';

export class BhProjektRow extends Adw.ActionRow {
    static {
        GObject.registerClass(
            { GTypeName: 'BhProjektRow', Template, InternalChildren: ['avatar', 'cluster', 'greeting'] },
            this,
        );
    }

    declare private _avatar: Adw.Avatar;
    declare private _cluster: Adw.WrapBox;
    declare private _greeting: Gtk.Label;

    /** `facts` are the words under the name, from the customer to the result. */
    constructor(
        p: Project,
        facts: readonly string[],
        private readonly actions: { open: () => void; remove: () => void },
    ) {
        super();
        this.set_title(p.name);
        this.set_subtitle(facts.join(' · '));
        this._avatar.set_text(p.name);
        const greeting = p.contactPerson?.greeting;
        this._greeting.set_visible(Boolean(greeting));
        this._greeting.set_label(fmt(_('Salutation: {name}'), { name: greeting ?? '' }));
        // With one button there is nothing to fold away; this gives it the size of a thumb on a phone.
        phoneRowActions(this._cluster);
        onNarrow(this, (narrow) => this.set_subtitle_lines(narrow ? phoneSubtitleLines(true) : 0));
        this.connect('activated', () => this.actions.open());
    }

    private _onDelete(): void {
        this.actions.remove();
    }
}

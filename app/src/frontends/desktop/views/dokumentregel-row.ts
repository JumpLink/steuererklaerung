/**
 * <BhDokumentregelRow> — which rule set the fields of a receipt (Idee 11).
 *
 * The built-in DMS stores the rule on the receipt, so the row states it as a fact. Paperless assigns by rules of
 * its own and does not record which: there the row asks `paperlessZuordnung`, which runs the rules against the
 * text again, and says "probably". That answer comes after the receipt is on screen: three list calls must not
 * hold it up.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { paperlessZuordnungForEntity } from '../../../core/actions/paperless/zuordnung.ts';
import { herkunftSatz } from '../../../core/dokumentregeln/regeln.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import Template from './dokumentregel-row.blp?template';
import { LoadToken } from './util.ts';

export class BhDokumentregelRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhDokumentregelRow', Template, InternalChildren: ['help'] }, this);
    }

    declare private _help: BhGlossaryHelp;
    private readonly token = new LoadToken();

    constructor() {
        super();
        this._help.explain('dokumentregel');
    }

    /** A receipt of the built-in DMS. */
    fill({ ruleOrigin }: Pick<DmsDocument, 'ruleOrigin'>): void {
        this.token.next();
        this.say(ruleOrigin ? herkunftSatz(ruleOrigin) : '');
        this.set_visible(Boolean(ruleOrigin));
    }

    async askPaperless(entityId: string, { id }: Pick<DmsDocument, 'id'>): Promise<void> {
        const token = this.token.next();
        this.say(_('Paperless assignment …'), _('Checking which Paperless rule applied'));
        this.set_visible(true);
        const [title, subtitle] = await paperlessZuordnungForEntity(entityId, Number(id)).then(
            ({ kopf, eintraege }) => [kopf, eintraege.map((e) => e.satz).join('\n')],
            (err: unknown) => [_('Paperless assignment not available'), errorText(err)],
        );
        if (token === this.token.current) this.say(title, subtitle);
    }

    private say(title: string, subtitle = ''): void {
        this.set_title(title);
        this.set_subtitle(subtitle);
    }
}

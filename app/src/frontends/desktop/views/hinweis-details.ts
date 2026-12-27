/** <BhHinweisDetails> — what stands below the text of a hint: what the check says, the bookings it is about, the actions. */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { HinweisStatus } from '../../../core/elster/hinweise.ts';
import type { YearHinweis } from '../../../core/presenters/hinweise.ts';
import { _, _n, fmt } from '../i18n.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import { BhBetroffenRow } from './betroffen-row.ts';
import Template from './hinweis-details.blp?template';
import { type HinweisKontext, openBetroffen, runHinweisHandlung } from './hinweis-handlung.ts';
import { BhHinweisKnopf } from './hinweis-knopf.ts';

/** Affected rows a card shows; the rest is a count — the full list is one click away (the action). */
const ZEILEN_MAX = 5;

/** The line under a hint that says what the check did when it found nothing (or could not run). */
function statusZeile(h: { status?: HinweisStatus; geprueft?: string; weil?: string }): string | null {
    if (h.status === 'ohne_befund')
        return h.geprueft
            ? fmt(_('Checked, nothing found: {what}'), { what: h.geprueft })
            : _('Checked, nothing found');
    if (h.status === 'nicht_pruefbar')
        return h.weil ? fmt(_('Not checkable because {reason}'), { reason: h.weil }) : _('Not checkable');
    return null;
}

export class BhHinweisDetails extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhHinweisDetails',
                Template,
                InternalChildren: [
                    'term',
                    'term_help',
                    'result',
                    'result_text',
                    'result_help',
                    'affected',
                    'more',
                    'actions',
                ],
            },
            this,
        );
    }

    declare private _term: Gtk.Box;
    declare private _term_help: BhGlossaryHelp;
    declare private _result: Gtk.Box;
    declare private _result_text: Gtk.Label;
    declare private _result_help: BhGlossaryHelp;
    declare private _affected: Gtk.ListBox;
    declare private _more: Gtk.Label;
    declare private _actions: Gtk.FlowBox;

    /** `parent` is the view the dialogs of an action open over. Without anything to say the box stays hidden. */
    fill(h: YearHinweis, parent: Gtk.Widget, ctx: HinweisKontext): void {
        if (h.begriff) this._term_help.explain(h.begriff);
        this._term.set_visible(Boolean(h.begriff) && this._term_help.get_visible());

        const status = statusZeile(h);
        this._result.set_visible(status != null);
        this._result_text.set_label(status ?? '');
        this._result_text.add_css_class(h.status === 'ohne_befund' ? 'success' : 'dim-label');
        this._result_help.explain('ohne-befund');

        const affected = h.betroffen ?? [];
        const shown = affected.slice(0, ZEILEN_MAX);
        for (const b of shown) this._affected.append(new BhBetroffenRow(b, () => openBetroffen(parent, ctx, b)));
        this._affected.set_visible(shown.length > 0);
        const more = shown.length ? affected.length - shown.length + (h.betroffenWeitere ?? 0) : 0;
        this._more.set_visible(more > 0);
        this._more.set_label(fmt(_n('and {n} more', 'and {n} more', more), { n: more }));

        const actions = h.erledigt ? [] : (h.handlungen ?? []);
        for (const [n, a] of actions.entries())
            this._actions.append(
                new BhHinweisKnopf(a, h.title, n === 0, () => runHinweisHandlung(parent, ctx, h.key, a)),
            );
        this._actions.set_visible(actions.length > 0);

        const parts = [this._term, this._result, this._affected, this._actions];
        this.set_visible(parts.some((part) => part.get_visible()));
    }
}

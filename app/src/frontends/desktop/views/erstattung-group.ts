/**
 * „Gehört das zu dieser Zahlung?" (Idee 9) — the group the booking detail and the „Zu prüfen" queue
 * show for an incoming payment that may refund an earlier debit: the best candidate beside the
 * question, Ja / Nein, and „Andere Zahlung wählen …" when there is more than one. „Ja" makes the
 * refund inherit the original's category and VAT rate; „Nein" hides that candidate for good.
 *
 * The group fills itself asynchronously and stays hidden while there is nothing to ask.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import {
    erstattungFrage,
    lehneErstattungAb,
    verknuepfeErstattung,
    type ErstattungKandidatView,
} from '../../../core/presenters/erstattungen.ts';
import { fmtDe } from '../../../core/lib/money.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { markup } from './util.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { type BhGlossaryHelp, lernmodusOn } from '../widgets/glossary-help.ts';
import { BhErstattungAuswahlDialog } from './erstattung-auswahl-dialog.ts';
import Template from './erstattung-group.blp';
import type { BhNextRow } from './next-row.ts';

function kandidatSub(k: ErstattungKandidatView): string {
    const art = k.exakt
        ? _('same amount')
        : fmt(_('partial refund — {amount} € still open'), { amount: fmtDe(k.offen) });
    return `${k.category} · ${art}${k.zweckTreffer ? ` · ${_('reference matches')}` : ''}`;
}

export class BhErstattungGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhErstattungGroup',
                Template,
                InternalChildren: ['help', 'candidate', 'no', 'yes', 'others'],
            },
            this,
        );
    }

    declare private _help: BhGlossaryHelp;
    declare private _candidate: Adw.ActionRow;
    declare private _no: Gtk.Button;
    declare private _yes: Gtk.Button;
    declare private _others: BhNextRow;

    private kandidaten: ErstattungKandidatView[] = [];
    private busy = false;

    /**
     * The group for one booking; it shows up once a candidate is found. `onChanged` runs after „Ja" or
     * „Nein" (the caller reloads; the EÜR changed on „Ja").
     */
    constructor(
        private readonly opener: Gtk.Widget,
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly txId: string,
        private readonly onChanged: (what: string) => void,
    ) {
        super();
        this._help.setTerm('erstattung');
        this._help.setLernmodus(lernmodusOn());
        erstattungFrage(appSession(), entity, year, txId)
            .then((frage) => this.fill(frage.kandidaten))
            .catch((err: unknown) => {
                console.error(`[app] Erstattung ${txId}: ${err instanceof Error ? err.message : err}`);
            });
    }

    private fill(kandidaten: ErstattungKandidatView[]): void {
        const best = kandidaten[0];
        if (!best) return;
        this.kandidaten = kandidaten;
        this._candidate.set_title(markup(best.zeile));
        this._candidate.set_subtitle(markup(kandidatSub(best)));
        this._no.set_tooltip_text(fmt(_('Does not belong to: {booking}'), { booking: best.zeile }));
        this._yes.set_tooltip_text(fmt(_('Belongs to: {booking}'), { booking: best.zeile }));
        const n = kandidaten.length;
        this._others.set_visible(n > 1);
        // markup-ok: numbers / catalogue text only
        this._others.set_subtitle(fmt(_n('{n} candidate', '{n} candidates', n), { n }));
        this.set_visible(true);
    }

    private _onYes(): void {
        this.link(this.kandidaten[0]);
    }

    private _onNo(): void {
        const { id } = this.kandidaten[0];
        this.run(_('Not assigned'), () => lehneErstattungAb(appSession(), this.entity, this.year, this.txId, id));
    }

    private _onOthers(): void {
        new BhErstattungAuswahlDialog(
            this.kandidaten.map((k) => ({ line: k.zeile, subtitle: kandidatSub(k), pick: () => this.link(k) })),
        ).present(this.opener);
    }

    /** The refund belongs to this payment. */
    private link(k: ErstattungKandidatView): void {
        this.run(fmt(_('Refund assigned: {category}'), { category: k.category }), () =>
            verknuepfeErstattung(appSession(), this.entity, this.year, this.txId, k.id),
        );
    }

    private run(what: string, write: () => Promise<unknown>): void {
        if (this.busy) return;
        this.busy = true;
        write()
            .then(() => {
                showToast(what);
                this.onChanged(what);
            })
            .catch((err) => errorDialog(this.opener, _('Refund'), errorText(err)))
            .finally(() => {
                this.busy = false;
            });
    }
}

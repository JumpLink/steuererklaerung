/**
 * Regel aus Auswahl — the marked bookings propose a pattern and a category, and before anything is
 * saved the dialog lists EVERY existing booking of the year the rule would classify. Deselecting a
 * hit makes it an exception of the rule (`ausnahmen`), so the person decides on the real list, not on
 * the pattern's promise. Pattern, hits and the reasons an example is not caught all come from the
 * core (`presenters/zu-pruefen.ts`); this dialog only shows them and saves.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { RegelAusAuswahl } from '../../../core/presenters/zu-pruefen.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import { loadEuerCategories } from '../data/decisions.ts';
import type { AppEntity } from '../entities.ts';
import { markup } from './util.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { BhInfoRow } from './info-row.ts';
import { BhTrefferRow } from './treffer-row.ts';
import Template from './regel-aus-auswahl-dialog.blp';

const KEINE_KATEGORIE = _('— Choose category —');

export class BhRegelAusAuswahlDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRegelAusAuswahlDialog',
                Template,
                InternalChildren: [
                    'stack',
                    'error_page',
                    'rule',
                    'pattern',
                    'category',
                    'incoming',
                    'hits',
                    'misses',
                    'banner',
                    'save',
                ],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _rule: Adw.PreferencesGroup;
    declare private _pattern: Adw.EntryRow;
    declare private _category: Adw.ComboRow;
    declare private _incoming: Adw.Banner;
    declare private _hits: Adw.PreferencesGroup;
    declare private _misses: Adw.PreferencesGroup;
    declare private _banner: Adw.Banner;
    declare private _save: Gtk.Button;

    private readonly entity: AppEntity;
    private readonly year: number;
    private readonly ids: string[];
    private readonly saved: (message: string) => void;

    private categories: string[] = [];
    private options: string[] = [];
    private vorschau: RegelAusAuswahl | null = null;
    private hitRows: BhTrefferRow[] = [];
    private missRows: BhInfoRow[] = [];
    /** Hits the person deselected — they become the rule's `ausnahmen`. */
    private readonly abgewaehlt = new Set<string>();
    /** The app fills the fields itself; that is no edit of the rule. */
    private filling = false;

    constructor(entity: AppEntity, year: number, ids: string[], saved: (message: string) => void) {
        super();
        this.entity = entity;
        this.year = year;
        this.ids = ids;
        this.saved = saved;
        this._rule.set_description(
            fmt(
                _n(
                    'From {n} marked transaction. The pattern is searched as text in the booking text (counterparty, purpose, reference), ignoring case.',
                    'From {n} marked transactions. The pattern is searched as text in the booking text (counterparty, purpose, reference), ignoring case.',
                    ids.length,
                ),
                { n: ids.length },
            ),
        );
        void this.load();
    }

    private async load(opts: { muster?: string; kategorie?: string } = {}): Promise<void> {
        try {
            if (this.categories.length === 0) {
                this.categories = await loadEuerCategories(this.entity, this.year).catch(() => []);
            }
            this.vorschau = await reads.regelAusAuswahl(this.entity, this.year, this.ids, opts);
            this.abgewaehlt.clear();
            this.filling = true;
            this.fill(this.vorschau);
            this.filling = false;
            this._stack.set_visible_child_name('content');
        } catch (err) {
            this._error_page.set_description(markup(errorText(err)));
            this._stack.set_visible_child_name('error');
        }
    }

    private fill(v: RegelAusAuswahl): void {
        if (this._pattern.get_text() !== v.muster) this._pattern.set_text(v.muster);
        this.options = [KEINE_KATEGORIE, ...this.categories];
        if (v.kategorie && !this.options.includes(v.kategorie)) this.options.splice(1, 0, v.kategorie);
        this._category.set_model(Gtk.StringList.new(this.options));
        this._category.set_selected(Math.max(0, this.options.indexOf(v.kategorie)));

        this._incoming.set_visible(v.eingaenge > 0);
        this._incoming.set_title(
            fmt(
                _(
                    '{n} of the marked transactions are incoming — own rules book as expense. Better add customers under Settings → Classification.',
                ),
                { n: v.eingaenge },
            ),
        );
        this.fillHits(v);
        this.fillMisses(v);
        this.updateSave();
    }

    /** Every existing transaction the rule would take. */
    private fillHits(v: RegelAusAuswahl): void {
        for (const row of this.hitRows) this._hits.remove(row);
        const n = v.treffer.length;
        // markup-ok: numbers / catalogue text only
        this._hits.set_title(fmt(_n('Matches {n} transaction', 'Matches {n} transactions', n), { n }));
        this._hits.set_description(
            n > 0
                ? _('Deselected transactions become exceptions to the rule and stay as they are.')
                : _('With this pattern and this category the rule matches no existing transaction.'),
        );
        this.hitRows = v.treffer.map((t) => {
            const now = fmt(_('now: {category} · {origin}'), { category: t.category, origin: t.herkunft });
            return new BhTrefferRow(t.zeile, now + (t.beispiel ? _(' · marked') : ''), (included) => {
                if (included) this.abgewaehlt.delete(t.id);
                else this.abgewaehlt.add(t.id);
                this.updateSave();
            });
        });
        for (const row of this.hitRows) this._hits.add(row);
    }

    /** The marked transactions the pattern does not catch, and why. */
    private fillMisses(v: RegelAusAuswahl): void {
        for (const row of this.missRows) this._misses.remove(row);
        this.missRows = v.nichtErfasst.map((n) => new BhInfoRow(n.zeile, n.warum));
        for (const row of this.missRows) this._misses.add(row);
        this._misses.set_visible(this.missRows.length > 0);
    }

    private selectedKategorie(): string {
        const k = this.options[this._category.get_selected()] ?? '';
        return k === KEINE_KATEGORIE ? '' : k;
    }

    /** Recompute the hits for the edited pattern / category — the preview must never show stale hits. */
    private _onRuleEdited(): void {
        if (this.filling) return;
        const muster = this._pattern.get_text().trim();
        const kategorie = this.selectedKategorie();
        if (muster === this.vorschau?.muster && kategorie === this.vorschau?.kategorie) return;
        this._stack.set_visible_child_name('loading');
        void this.load({ muster, kategorie });
    }

    private updateSave(): void {
        const v = this.vorschau;
        const kept = v ? v.treffer.filter((t) => !this.abgewaehlt.has(t.id)).length : 0;
        this._save.set_sensitive(!!v?.muster && !!v?.kategorie && kept > 0);
    }

    private async _onSave(): Promise<void> {
        const v = this.vorschau;
        if (!v || !v.muster || !v.kategorie) return;
        try {
            const result = (await runAction(
                'remember_rule',
                {
                    entityId: this.entity.id,
                    pattern: v.muster,
                    category: v.kategorie,
                    exceptions: [...this.abgewaehlt],
                },
                { origin: 'desktop', context: { extra: { session: appSession() } } },
            )) as { added: boolean };
            const ausnahmen =
                this.abgewaehlt.size > 0
                    ? fmt(_n(' · {n} exception', ' · {n} exceptions', this.abgewaehlt.size), {
                          n: this.abgewaehlt.size,
                      })
                    : '';
            this.saved(
                fmt(
                    result.added
                        ? _('Rule saved: “{pattern}” → {category}')
                        : _('Rule already existed: “{pattern}” → {category}'),
                    {
                        pattern: markup(v.muster),
                        category: markup(v.kategorie),
                    },
                ) + ausnahmen,
            );
            this.close();
        } catch (err) {
            this._banner.set_title(markup(fmt(_('Could not save: {error}'), { error: errorText(err) })));
            this._banner.set_revealed(true);
        }
    }
}

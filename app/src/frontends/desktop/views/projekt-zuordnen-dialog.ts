/**
 * Projekt zuordnen (Idee 14) — assign the marked expenses to a project. The same dialog serves the
 * Buchungen list (N marked bookings) and the booking detail (one booking).
 *
 * Optionally the text the bookings share is remembered as a project RULE: before anything is saved the
 * dialog lists every existing expense of the year that rule would take (`projektRegelVorschau`), and a
 * deselected hit becomes an exception of the rule, so the person decides on the real list. A decision
 * on a booking always wins over a rule. All matching lives in the core; this dialog shows and saves.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { ProjektRegelVorschau } from '../../../core/presenters/projekt.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { appSession } from '../data/session.ts';
import { reads } from '../read/index.ts';
import { _, _n, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import type { AppEntity } from '../entities.ts';
import { markup } from './util.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { BhInfoRow } from './info-row.ts';
import { BhTrefferRow } from './treffer-row.ts';
import Template from './projekt-zuordnen-dialog.blp?template';

export interface ProjektOption {
    id: string;
    name: string;
}

export class BhProjektZuordnenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhProjektZuordnenDialog',
                Template,
                InternalChildren: ['stack', 'expenses', 'project', 'rule', 'pattern', 'hits', 'banner', 'assign'],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _expenses: Adw.PreferencesGroup;
    declare private _project: Adw.ComboRow;
    declare private _rule: Adw.SwitchRow;
    declare private _pattern: Adw.EntryRow;
    declare private _hits: Adw.PreferencesGroup;
    declare private _banner: Adw.Banner;
    declare private _assign: Gtk.Button;

    private hitRows: Gtk.Widget[] = [];
    private vorschau: ProjektRegelVorschau | null = null;
    /** Hits the person deselected — they become the rule's `ausnahmen`. */
    private readonly abgewaehlt = new Set<string>();
    private loadSeq = 0;

    /**
     * @param erlaubeKein offer „Kein Projekt" (deciding that a booking belongs to none, so a rule leaves it
     *   alone) as an entry of the project list.
     */
    constructor(
        private readonly entity: AppEntity,
        private readonly year: number,
        private readonly ids: string[],
        private readonly projekte: ProjektOption[],
        erlaubeKein: boolean,
        private readonly saved: (message: string, ids: string[]) => void,
        narrowSource?: Gtk.Widget,
    ) {
        super();
        this._stack.set_visible_child_name(projekte.length === 0 ? 'empty' : 'content');
        // markup-ok: numbers / catalogue text only
        this._expenses.set_title(fmt(_n('{n} expense', '{n} expenses', ids.length), { n: ids.length }));
        this._project.set_model(
            Gtk.StringList.new([...projekte.map((p) => p.name), ...(erlaubeKein ? [_('No project')] : [])]),
        );
        this._project.connect('notify::selected', () => this.projektGeaendert());
        phoneSizeDialog(this, 640, narrowSource ?? this);
    }

    /** The chosen project id, or null for „Kein Projekt". */
    private gewaehlt(): string | null {
        return this.projekte[this._project.get_selected()]?.id ?? null;
    }

    private projektGeaendert(): void {
        const kein = this.gewaehlt() == null;
        this._rule.set_sensitive(!kein);
        if (kein) this._rule.set_active(false);
        else if (this._rule.get_active()) this._onPatternApplied();
    }

    private _onRuleToggled(): void {
        if (this._rule.get_active()) this._onPatternApplied();
        this.updateSave();
    }

    private _onPatternApplied(): void {
        void this.ladeVorschau(this._pattern.get_text().trim());
    }

    private async ladeVorschau(muster?: string): Promise<void> {
        const projectId = this.gewaehlt();
        if (projectId == null) return;
        const seq = ++this.loadSeq;
        try {
            const v = await reads.projektRegelVorschau(this.entity, this.year, this.ids, projectId, {
                muster: muster || undefined,
            });
            if (seq !== this.loadSeq) return;
            this.vorschau = v;
            this.abgewaehlt.clear();
            if (this._pattern.get_text() !== v.muster) this._pattern.set_text(v.muster);
            this.zeigeTreffer(v);
        } catch (err) {
            this.zeigeFehler(err);
        }
        this.updateSave();
    }

    private zeigeTreffer(v: ProjektRegelVorschau): void {
        for (const row of this.hitRows) this._hits.remove(row);
        this._hits.set_title(
            fmt(_n('Hits {n} expense', 'Hits {n} expenses', v.treffer.length), { n: v.treffer.length }),
        );
        this._hits.set_description(
            v.treffer.length > 0
                ? _('Deselected expenses become exceptions of the rule and stay without a project.')
                : v.muster
                  ? _('With this pattern the rule claims no existing expense.')
                  : _('No common pattern — type one in.'),
        );
        this.hitRows = [
            ...v.treffer.map(
                (t) =>
                    new BhTrefferRow(
                        t.zeile,
                        t.beispiel ? _('marked') : _('another expense with this pattern'),
                        (included) => {
                            if (included) this.abgewaehlt.delete(t.id);
                            else this.abgewaehlt.add(t.id);
                        },
                    ),
            ),
            ...v.nichtErfasst.map((n) => new BhInfoRow(n.zeile, fmt(_('not included: {reason}'), { reason: n.warum }))),
        ];
        for (const row of this.hitRows) this._hits.add(row);
    }

    private updateSave(): void {
        this._assign.set_sensitive(!this._rule.get_active() || !!this.vorschau?.muster);
    }

    private zeigeFehler(err: unknown): void {
        this._banner.set_title(markup(fmt(_('Could not save: {error}'), { error: errorText(err) })));
        this._banner.set_revealed(true);
    }

    private async _onAssign(): Promise<void> {
        const projectId = this.gewaehlt();
        const regelAn = this._rule.get_active() && projectId != null;
        const muster = this._pattern.get_text().trim();
        try {
            const ausnahmen = [...this.abgewaehlt];
            const r = (await runAction(
                'assign_project',
                {
                    entityId: this.entity.id,
                    year: this.year,
                    transactionIds: this.ids,
                    projectId,
                    decidedBy: 'app',
                    rule: regelAn ? { pattern: muster, exceptions: ausnahmen } : undefined,
                },
                { origin: 'desktop', context: { extra: { session: appSession() } } },
            )) as {
                zugeordnet: string[];
                unveraendert: string[];
                viaRegel: string[];
                uebersprungen: Array<{ id: string; warum: string }>;
                regel?: { added: boolean };
            };
            const name = this.projekte.find((p) => p.id === projectId)?.name;
            const n = r.zugeordnet.length + r.unveraendert.length + r.viaRegel.length;
            const was =
                projectId == null
                    ? fmt(_n('{n} expense: no project', '{n} expenses: no project', n), { n })
                    : fmt(_n('{n} expense → project “{name}”', '{n} expenses → project “{name}”', n), {
                          n,
                          name: markup(name ?? projectId),
                      });
            const regelText = r.regel
                ? ` · ${fmt(r.regel.added ? _('rule “{pattern}” remembered') : _('rule “{pattern}” already existed'), { pattern: markup(muster) })}`
                : '';
            const skip = r.uebersprungen.length ? ` · ${fmt(_('{n} skipped'), { n: r.uebersprungen.length })}` : '';
            this.saved(`${was}${regelText}${skip}`, [...r.zugeordnet, ...r.viaRegel]);
            this.close();
        } catch (err) {
            this.zeigeFehler(err);
        }
    }
}

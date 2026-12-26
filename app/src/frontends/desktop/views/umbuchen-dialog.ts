/**
 * Umbuchen — change a booking's category, record why, or take the change back.
 *
 * The capability existed and had exactly one door: the Herleitung dialog, reachable only from a
 * figure in the EÜR. From the Buchungen list — the view a person actually scrolls when they think
 * "that one is booked wrong" — the detail sheet was read-only, and its own header comment said so.
 *
 * `removeClassificationDecision` and `restoreClassificationDecision` had NO caller outside the
 * beleg-review Undo path at all: once a booking was reclassified by hand, the app offered no way
 * back to what the rule or the receipt said.
 *
 * A focused dialog rather than an extraction of the Herleitung's leaf page: that leaf is bound to
 * `FigureRow`, the dialog's NavigationView and a `spawningPage` reloader. Pulling those apart would
 * have been a refactor of the EÜR drill-down in service of a different view — this needs a
 * transaction id, its current category, and the year's category list.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import { suggestPattern } from '../../../core/actions/classification-rules.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { loadEuerCategories } from '../data/decisions.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { markup } from './util.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { phoneDialogScroller, phoneSizeDialog } from '../widgets/responsive.ts';
import Template from './umbuchen-dialog.blp?template';

/** The booking being reclassified — the subset both call sites can supply. */
export interface UmbuchenTarget {
    transactionId: string;
    /** The category it is booked under right now. */
    category: string;
    /** How that category was arrived at — `manual` means a decision exists to take back. */
    source: string;
    counterparty?: string;
    purpose?: string;
    note?: string;
    /** What applies once the manual decision is taken back („Danach gilt wieder: …"). */
    danach?: string;
}

export type UmbuchenResult = (message: string, changed: boolean) => void;

export class BhUmbuchenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhUmbuchenDialog',
                Template,
                InternalChildren: [
                    'stack',
                    'scroller',
                    'transaction',
                    'category',
                    'note',
                    'remember_group',
                    'remember',
                    'banner',
                    'undo_group',
                ],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _scroller: Gtk.ScrolledWindow;
    declare private _transaction: Adw.ActionRow;
    declare private _category: Adw.ComboRow;
    declare private _note: Adw.EntryRow;
    declare private _remember_group: Adw.PreferencesGroup;
    declare private _remember: Adw.SwitchRow;
    declare private _banner: Adw.Banner;
    declare private _undo_group: Adw.PreferencesGroup;

    private readonly entity: AppEntity;
    private readonly year: number;
    private readonly target: UmbuchenTarget;
    private readonly done: UmbuchenResult;
    /** The pattern the row offers to remember — null when the booking suggests none. */
    private readonly pattern: string | null;
    private categories: string[] = [];

    constructor(
        entity: AppEntity,
        year: number,
        target: UmbuchenTarget,
        done: UmbuchenResult,
        narrowSource?: Gtk.Widget,
    ) {
        super();
        this.entity = entity;
        this.year = year;
        this.target = target;
        this.done = done;
        // "Als Regel merken" — the moment the judgement is made is the only moment it is cheap to
        // record. Without it, a person working without AI reclassifies one booking at a time
        // forever and never teaches the program anything; the rule chain then keeps asking the same
        // question of every future booking from the same supplier.
        //
        // Only offered when the booking suggests a pattern that could match a FUTURE booking (see
        // suggestPattern): a rule built from an invoice number catches one payment and nothing else,
        // which is a switch that promises learning and delivers noise.
        this.pattern = suggestPattern(target) || null;
        this.fill();
        phoneSizeDialog(this, 520, narrowSource ?? this);
        phoneDialogScroller(this._scroller, narrowSource ?? this);
        void this.load();
    }

    private fill(): void {
        const { counterparty, purpose, note, source, danach } = this.target;
        this._transaction.set_title(markup(counterparty?.trim() || purpose?.trim() || '—'));
        this._transaction.set_subtitle(markup(purpose?.trim() ?? ''));
        this._note.set_text(note ?? '');
        if (this.pattern) {
            this._remember.set_title(markup(fmt(_('Remember as rule: “{pattern}”'), { pattern: this.pattern })));
            this._remember_group.set_visible(true);
        }
        // Only offered when there IS a manual decision to take back. Showing it otherwise promises
        // an undo for something the user never did.
        this._undo_group.set_visible(source === 'manual');
        if (danach != null) this._undo_group.set_description(markup(danach));
    }

    private async load(): Promise<void> {
        let known: string[];
        try {
            known = await loadEuerCategories(this.entity, this.year);
        } catch {
            // A missing category list is not a reason to refuse the edit: the current category is
            // always offered, so a booking can still be given a Begründung.
            known = [];
        }
        // The current category is always in the list, even when it is not among the year's
        // categories — otherwise reopening the dialog would silently propose a different one.
        const { category } = this.target;
        this.categories = known.includes(category) ? known : [category, ...known];
        this._category.set_model(Gtk.StringList.new(this.categories));
        this._category.set_selected(this.categories.indexOf(category));
        this._stack.set_visible_child_name('content');
    }

    private async _onSave(): Promise<void> {
        const category = this.categories[this._category.get_selected()] ?? this.target.category;
        const text = (this._note.get_text() ?? '').trim();

        // recordClassificationDecision refuses an empty decision, and rightly so — but the user
        // pressing Speichern without changing anything deserves an explanation, not that error.
        if (category === this.target.category && text === (this.target.note ?? '')) {
            this.warn(_('Nothing changed.'));
            return;
        }
        try {
            await runAction(
                'record_classification_decision',
                {
                    transactionId: this.target.transactionId,
                    category,
                    note: text || null,
                    decidedBy: 'app',
                },
                { origin: 'desktop' },
            );
            appSession().invalidate(this.entity.id);
            // The rule is a SEPARATE, secondary write: the reclassification already succeeded, so a
            // failing rule must be reported without pretending the booking was not rebooked.
            let learned = '';
            if (this.pattern && this._remember.get_active()) {
                try {
                    const result = (await runAction(
                        'remember_rule',
                        { entityId: this.entity.id, pattern: this.pattern, category },
                        { origin: 'desktop' },
                    )) as { added: boolean };
                    learned = result.added ? _(' · rule remembered') : _(' · rule already existed');
                } catch (err) {
                    learned = fmt(_(' · rule NOT remembered ({error})'), {
                        error: errorText(err),
                    });
                }
            }
            this.done(fmt(_('Reclassified to {category}'), { category }) + learned, true);
            this.close();
        } catch (err) {
            this.warn(fmt(_('Could not save: {error}'), { error: errorText(err) }));
        }
    }

    private async _onRemove(): Promise<void> {
        try {
            await runAction(
                'remove_classification_decision',
                { transactionId: this.target.transactionId },
                { origin: 'desktop' },
            );
            appSession().invalidate(this.entity.id);
            this.done(_('Transfer reverted'), true);
            this.close();
        } catch (err) {
            this.warn(fmt(_('Could not revert: {error}'), { error: errorText(err) }));
        }
    }

    private warn(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}

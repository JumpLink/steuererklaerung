/**
 * <BhFristenView> — what is due, what is overdue, and what has been filed but not paid.
 *
 * Deliberately not about one entity: every other view shows one firm in one year, this is the screen
 * against forgetting, and a deadline one cannot see because another entity is selected is the one missed.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { filingEventLabel } from '../../../core/actions/filing-events.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { deDate } from '../../../core/lib/format.ts';
import {
    type FilingEventItem,
    type FristenData,
    loadFristen,
    type OffeneSteuerzahlung,
    type OpenItem,
    type SteuerTermin,
} from '../data/fristen.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { errorDialog } from './dialogs.ts';
import { BhFilingEventDialog } from './filing-event-dialog.ts';
import { BhFristErledigenDialog, type FristAction, type FristTarget } from './frist-erledigen-dialog.ts';
import { BhFristRow, urgency } from './frist-row.ts';
import './fristen-gruppe.ts';
import type { BhFristenGruppe } from './fristen-gruppe.ts';
import Template from './fristen-view.blp?template';
import { LoadToken, loadIntoStack } from './util.ts';

const dueText = (date: string | null | undefined): string | null =>
    date ? fmt(_('due {date}'), { date: deDate(date) }) : null;

export class BhFristenView extends Adw.Bin {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhFristenView',
                Template,
                InternalChildren: ['stack', 'error_page', 'letters', 'payments', 'dates', 'open_items'],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _letters: BhFristenGruppe;
    declare private _payments: BhFristenGruppe;
    declare private _dates: BhFristenGruppe;
    declare private _open_items: BhFristenGruppe;
    private readonly token = new LoadToken();

    /** Entity and year are left out on purpose, see above. */
    reload(_entity: AppEntity, _year: number): void {
        this.refresh();
    }

    private refresh(): void {
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: _('Deadlines could not be loaded'),
            load: () => loadFristen(),
            fill: (data) => this.fill(data),
        });
    }

    private fill({ letters, steuerzahlungen, steuertermine, openItems, errors }: FristenData): void {
        this._letters.fill(
            letters.map((item) => this.letterRow(item)),
            errors.letters,
        );
        this._payments.fill(
            steuerzahlungen.map((item) => this.paymentRow(item)),
            errors.steuerzahlungen,
        );
        this._dates.fill(
            steuertermine.map((item) => this.dateRow(item)),
            errors.steuertermine,
        );
        this._open_items.fill(
            openItems.map((item) => this.openItemRow(item)),
            errors.openItems,
        );
    }

    private letterRow(item: FilingEventItem): BhFristRow {
        return new BhFristRow({
            title: item.filing,
            facts: [item.entityName, filingEventLabel(item.type), dueText(item.dueDate), item.note],
            urgency: item.dueDate ? urgency(item.daysUntil, item.overdue) : undefined,
            action: { label: _('Done'), run: () => void this.closeLetter(item) },
            open: () => this.openLetter(item),
        });
    }

    private paymentRow(z: OffeneSteuerzahlung): BhFristRow {
        const { entityId, kind, period, label, amount } = z;
        return new BhFristRow({
            title: label,
            facts: [z.entityName, dueText(z.dueDate) ?? z.note, urgency(z.daysUntil, z.overdue).text],
            amount,
            late: z.overdue,
            action: { label: _('Paid'), run: () => this.tickOff({ entityId, kind, period, label, amount }, 'paid') },
        });
    }

    private dateRow(t: SteuerTermin): BhFristRow {
        const { entityId, kind, period, label } = t;
        return new BhFristRow({
            title: label,
            facts: [t.entityName, dueText(t.dueDate)],
            urgency: urgency(t.daysUntil, t.overdue),
            action: { label: _('Filed'), run: () => this.tickOff({ entityId, kind, period, label }, 'filed') },
        });
    }

    private openItemRow(item: OpenItem): BhFristRow {
        return new BhFristRow({
            title: item.title?.trim() || fmt(_('Receipt #{id}'), { id: item.id }),
            facts: [item.correspondent, dueText(item.dueDate), urgency(item.daysUntil, item.overdue).text],
            amount: item.amount,
            late: item.overdue,
        });
    }

    private _onAddLetter(): void {
        this.openLetter(null);
    }

    private openLetter(item: FilingEventItem | null): void {
        new BhFilingEventDialog(item, (message) => {
            showToast(message);
            this.refresh();
        }).openOver(this);
    }

    private async closeLetter(item: FilingEventItem): Promise<void> {
        try {
            const closedAt = new Date().toISOString().slice(0, 10);
            await runAction('update_filing_event', { id: item.id, closedAt }, { origin: 'desktop' });
            showToast(_('Marked as done'));
            this.refresh();
        } catch (err) {
            void errorDialog(this, _('Could not save'), errorText(err));
        }
    }

    /** Ask for the day and record it. The register feeds the other groups too, so everything is read again. */
    private tickOff(target: FristTarget, action: FristAction): void {
        new BhFristErledigenDialog(target, action, (message, changed) => {
            showToast(message);
            if (changed) this.refresh();
        }).present(this);
    }
}

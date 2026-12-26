/**
 * <BhHerleitungDialog> — how a tax figure comes about: its formula, its parts, and the bookings behind it.
 *
 * A dialog with a navigation of its own, so going from the profit to the expenses to one booking leaves the
 * window behind it alone. Every figure comes from the core as it is; nothing is computed here. A booking
 * opens the page where a person corrects its category. That changes the figure, so the page it was opened
 * from loads again.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { FigureRef, FigureRow } from '../../../core/actions/elster/explain.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { FreiErgebnis, FreiTerm } from '../../../core/elster/frei-verfuegbar.ts';
import { istAufteilung, istErstattung } from '../../../core/elster/zu-pruefen.ts';
import {
    loadDecision,
    loadDecisionLog,
    loadDocMeta,
    loadEuerCategories,
    removeDecision,
    saveDecision,
    type ClassificationDecisionInput,
} from '../data/decisions.ts';
import { appSession } from '../data/session.ts';
import type { AppEntity } from '../entities.ts';
import { errorText } from '../error-text.ts';
import { _ } from '../i18n.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { phoneSizeDialog } from '../widgets/responsive.ts';
import { aufteilungAufheben } from './aufteilen-dialog.ts';
import { BhBuchungDetailInhalt, type BuchungDetail } from './buchung-detail-inhalt.ts';
import { errorDialog } from './dialogs.ts';
import Template from './herleitung-dialog.blp?template';
import { BhHerleitungInhalt } from './herleitung-inhalt.ts';
import { BhHerleitungPage } from './herleitung-page.ts';

export class BhHerleitungDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhHerleitungDialog', Template, InternalChildren: ['pages'] }, this);
    }

    declare private _pages: Adw.NavigationView;

    private entity!: AppEntity;
    private year = 0;
    private narrowSource!: Gtk.Widget;

    /** Present the derivation of `ref` over a view. */
    openOver(parent: Gtk.Widget, entity: AppEntity, year: number, ref: FigureRef | string): void {
        this.entity = entity;
        this.year = year;
        this.presentOver(parent, () => this.pushFigure(ref));
    }

    /** Present a combined figure (what is free to spend, the tax reserve), which comes complete from the core. */
    openErgebnis(parent: Gtk.Widget, result: FreiErgebnis): void {
        this.set_title(result.label);
        this.presentOver(parent, () => {
            const content = new BhHerleitungInhalt(parent).showResult(result, (term) => this.pushTerm(term));
            this._pages.push(newPage(result.label).showContent(content));
        });
    }

    private presentOver(parent: Gtk.Widget, pushFirst: () => void): void {
        this.narrowSource = parent;
        phoneSizeDialog(this, 760, parent);
        pushFirst();
        this.present(parent);
    }

    private pushTerm(term: FreiTerm): void {
        const content = new BhHerleitungInhalt(this.narrowSource).showTerm(term);
        this._pages.push(newPage(term.label).showContent(content));
    }

    private pushFigure(ref: FigureRef | string): void {
        const page = newPage(_('Derivation'));
        const words = {
            loading: _('Calculating derivation …'),
            failed: _('Could not calculate the derivation'),
        };
        const reload = (): void =>
            page.load(
                words,
                () => reads.figureExplanation(this.entity, this.year, ref),
                (figure) => {
                    page.set_title(figure.label);
                    return new BhHerleitungInhalt(this.narrowSource).showFigure(figure, {
                        ref: (child) => this.pushFigure(child),
                        booking: (row) => this.pushBooking(row, reload),
                    });
                },
            );
        reload();
        this._pages.push(page);
    }

    // ── One booking ───────────────────────────────────────────────────────────────────────────────

    /** `changed` runs after a decision, when the person is back on the page the booking was opened from. */
    private pushBooking(row: FigureRow, changed: () => void): void {
        const back = (): void => {
            this._pages.pop();
            changed();
        };
        const page = newPage(_('Booking detail'));
        page.load(
            { loading: _('Loading booking …'), failed: _('Could not load the booking detail') },
            () => this.loadBooking(row),
            (detail) =>
                new BhBuchungDetailInhalt(this.narrowSource, row, detail, {
                    decide: (input) => void this.decide(input, back),
                    takeBack: (then) => void this.takeBack(row, then, back),
                }),
        );
        this._pages.push(page);
    }

    private async loadBooking({ transactionId, provenance }: FigureRow): Promise<BuchungDetail> {
        const [categories, docMeta] = await Promise.all([
            loadEuerCategories(this.entity, this.year),
            provenance.documentId == null ? null : loadDocMeta(this.entity, provenance.documentId),
        ]);
        return {
            categories,
            docMeta,
            decision: loadDecision(this.entity, transactionId),
            log: loadDecisionLog(this.entity, transactionId),
        };
    }

    private async decide(input: ClassificationDecisionInput, done: () => void): Promise<void> {
        try {
            await saveDecision(this.entity, input);
            showToast(_('Booking updated'));
            done();
        } catch (err) {
            void errorDialog(this, _('Could not save'), errorText(err));
        }
    }

    private async takeBack({ transactionId, provenance }: FigureRow, then: string, done: () => void): Promise<void> {
        if (istAufteilung(provenance)) {
            await aufteilungAufheben(this, this.entity, this.year, transactionId, then, done);
            return;
        }
        const refund = istErstattung(provenance);
        try {
            // A linked refund is undone by lifting the link; there is no decision about a category to remove.
            if (refund) await this.unlinkRefund(transactionId);
            else await removeDecision(this.entity, transactionId);
            appSession().invalidate(this.entity.id);
            showToast(refund ? _('Unlinked') : _('Transfer taken back'));
            done();
        } catch (err) {
            void errorDialog(this, _('Could not take back'), errorText(err));
        }
    }

    private async unlinkRefund(transactionId: string): Promise<void> {
        await runAction(
            'resolve_refund',
            { entityId: this.entity.id, transactionId },
            { origin: 'desktop', context: { extra: { session: appSession() } } },
        );
    }
}

function newPage(title: string): BhHerleitungPage {
    const page = new BhHerleitungPage();
    page.set_title(title);
    return page;
}

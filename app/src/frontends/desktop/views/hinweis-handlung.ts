/**
 * What a Hinweis does in the native app — shared by the Auswertungen „Einblicke" cards
 * and the Übersicht „Als Nächstes" list, so both open the same dialogs for the same action.
 *
 * The core describes an action frontend-agnostically ({@link HinweisZiel}: a view, a dialog for one
 * subject, or the „in Ordnung" core action); this module maps it onto the app's navigation and the
 * dialogs that already exist — the booking sheet, the Beleg picker, Umbuchen with „Als Regel merken",
 * the invoice detail, the import dialog and the pre-filled „Wirtschaftsgut erfassen". A hint never changes anything by itself: every write is
 * the click on one of these.
 */

import type Gtk from '@girs/gtk-4.0';

import type { HinweisAnsicht, HinweisBetroffen, HinweisHandlung } from '../../../core/elster/hinweise.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import type { EnrichedTxRow } from '../../../core/presenters/buchungen.ts';
import { loadCapabilities, loadOutgoingInvoices } from '../../../core/presenters/rechnungen.ts';
import { appSession } from '../data/session.ts';
import { loadDms } from '../data/settings.ts';
import { navigateTo, type NavViewId } from '../nav.ts';
import { showToast } from '../toast.ts';
import type { AppEntity } from '../entities.ts';
import { BhTxDetailDialog } from './tx-detail-dialog.ts';
import { BhBelegLinkDialog } from './beleg-link-dialog.ts';
import { BhUmbuchenDialog } from './umbuchen-dialog.ts';
import { BhRechnungDetailDialog } from './rechnung-detail-dialog.ts';
import { BhAddAccountDialog } from './konto-hinzufuegen-dialog.ts';
import { BhBelegMetadatenDialog } from './beleg-metadaten-dialog.ts';
import { BhAnlagegutErfassenDialog } from './anlagegut-erfassen-dialog.ts';
import { reads } from '../read/index.ts';
import { prefillRecordOf } from '../../../core/invoices/e-rechnung/index.ts';
import { errorDialog } from './dialogs.ts';
import { _ } from '../i18n.ts';
import { errorText } from '../error-text.ts';

/** The entity-year a hint belongs to, and what to do once an action changed something. */
export interface HinweisKontext {
    entity: AppEntity;
    year: number;
    onChanged: () => void;
}

const ANSICHT: Record<HinweisAnsicht, { view: NavViewId; tab?: string }> = {
    buchungen: { view: 'transactions' },
    'beleg-eingang': { view: 'review' },
    konten: { view: 'konten' },
    rechnungen: { view: 'rechnungen' },
    anlagen: { view: 'steuer', tab: 'anlagen' },
    fristen: { view: 'fristen' },
};

/** One booking of the entity-year as the booking sheet needs it. */
async function findTx(ctx: HinweisKontext, id: string): Promise<EnrichedTxRow> {
    const { rows } = await reads.enrichedTransactions(ctx.entity, ctx.year);
    const row = rows.find((r) => r.id === id);
    if (!row) throw new Error(_('The transaction was not found in this year.'));
    return row;
}

function changed(ctx: HinweisKontext): () => void {
    return () => {
        // Every action here changes what the EÜR or the Hinweise are computed from.
        appSession().invalidate(ctx.entity.id, ctx.year);
        ctx.onChanged();
    };
}

async function openTx(parent: Gtk.Widget, ctx: HinweisKontext, id: string): Promise<void> {
    const row = await findTx(ctx, id);
    let paperlessBase: string | null = null;
    try {
        paperlessBase = loadDms(ctx.entity).paperlessUrl ?? null;
    } catch {
        paperlessBase = null;
    }
    new BhTxDetailDialog().openOver(parent, row, paperlessBase, {
        entity: ctx.entity,
        year: ctx.year,
        onChanged: changed(ctx),
    });
}

async function openInvoice(parent: Gtk.Widget, ctx: HinweisKontext, id: string): Promise<void> {
    const invoice = (await loadOutgoingInvoices(ctx.entity.id)).find((i) => i.id === id);
    if (!invoice) throw new Error(_('The invoice was not found.'));
    const dialog = new BhRechnungDetailDialog();
    dialog.onChanged = changed(ctx);
    dialog.openOver(parent, ctx.entity, invoice, loadCapabilities(ctx.entity.id));
}

/** One document of the entity-year in its metadata editor — the Beleg's own detail in the app. */
async function openBeleg(parent: Gtk.Widget, ctx: HinweisKontext, id: string): Promise<void> {
    const { docs } = await reads.documents(ctx.entity, ctx.year);
    const doc = docs.find((d) => d.id === id);
    if (!doc) throw new Error(_('The receipt was not found in this year.'));
    const done = changed(ctx);
    new BhBelegMetadatenDialog(
        doc,
        ctx.entity,
        docs.map(prefillRecordOf),
        (message, didChange) => {
            showToast(message);
            if (didChange) done();
        },
        parent,
    ).present(parent);
}

async function dispatch(
    parent: Gtk.Widget,
    ctx: HinweisKontext,
    key: string,
    handlung: HinweisHandlung,
): Promise<void> {
    const target = handlung.target;
    if (target.art === 'ansicht') {
        const ziel = ANSICHT[target.ansicht];
        // Forderungen are a tab of the Rechnungen hub, not the invoice list itself.
        navigateTo(parent, ziel.view, target.filter === 'forderungen' ? 'forderungen' : ziel.tab);
        return;
    }
    if (target.art === 'aktion') {
        await runAction(
            'mark_hint_done',
            { entityId: ctx.entity.id, year: ctx.year, key },
            { origin: 'desktop', context: { extra: { session: appSession() } } },
        );
        showToast(_('Marked as fine'));
        ctx.onChanged();
        return;
    }
    const ref = target.ref ?? '';
    switch (target.dialog) {
        case 'buchung':
            await openTx(parent, ctx, ref);
            return;
        case 'beleg':
            await openBeleg(parent, ctx, ref);
            return;
        case 'beleg-zuordnen': {
            const r = await findTx(ctx, ref);
            const dialog = new BhBelegLinkDialog();
            dialog.onLinked = changed(ctx);
            dialog.openOver(parent, ctx.entity, {
                id: r.id,
                bookingDate: r.bookingDate,
                counterparty: r.counterparty,
                purpose: r.purpose,
                net: r.net,
                vat: r.vat,
            });
            return;
        }
        case 'regel-anlegen': {
            const r = await findTx(ctx, ref);
            const done = changed(ctx);
            new BhUmbuchenDialog(
                ctx.entity,
                ctx.year,
                {
                    transactionId: r.id,
                    category: r.category,
                    source: r.source,
                    counterparty: r.counterparty,
                    purpose: r.purpose,
                    note: r.note,
                },
                (message, didChange) => {
                    showToast(message);
                    if (didChange) done();
                },
            ).present(parent);
            return;
        }
        case 'rechnung':
            await openInvoice(parent, ctx, ref);
            return;
        case 'kontoauszug-import': {
            const done = changed(ctx);
            const dialog = new BhAddAccountDialog((message, didChange) => {
                showToast(message);
                if (didChange) {
                    appSession().invalidate();
                    done();
                }
            }, parent);
            dialog.openPage('file');
            dialog.present(parent);
            return;
        }
        case 'anlagegut-erfassen': {
            const done = changed(ctx);
            new BhAnlagegutErfassenDialog(ctx.entity, target.vorbelegung ?? null, done).present(parent);
            return;
        }
    }
}

/** Run one action of hint `key`; a failure lands in an error dialog, never in a crash. */
export function runHinweisHandlung(
    parent: Gtk.Widget,
    ctx: HinweisKontext,
    key: string,
    handlung: HinweisHandlung,
): void {
    dispatch(parent, ctx, key, handlung).catch((err: unknown) => errorDialog(parent, handlung.label, errorText(err)));
}

/** Open one affected booking, invoice or Beleg. */
export function openBetroffen(parent: Gtk.Widget, ctx: HinweisKontext, b: HinweisBetroffen): void {
    const run =
        b.art === 'rechnung'
            ? openInvoice(parent, ctx, b.id)
            : b.art === 'beleg'
              ? openBeleg(parent, ctx, b.id)
              : openTx(parent, ctx, b.id);
    run.catch((err: unknown) => errorDialog(parent, _('Could not open'), errorText(err)));
}

/**
 * Filling in a receipt's fields by hand — the KI-free path through Beleg-Eingang.
 *
 * Everything the app knows about a receipt beyond its filename comes from the AI: `extract-invoice`
 * reads the amounts, the date, the correspondent and the invoice number out of the OCR text. With
 * no model configured, a receipt stays a PDF with a name — and the EÜR, which joins on those very
 * fields, cannot see it.
 *
 * There was no way to type them in. That is what makes "ohne KI nutzbar" a claim rather than a
 * fact, so this is the dialog that closes it: the same `setMetadata` the AI review path writes
 * through, so a receipt corrected by hand is indistinguishable from one the model got right.
 *
 * A receipt that is NOT an e-invoice gets a suggestion from the sender's last invoice (VAT rate,
 * direction — `prefillFromLastInvoice`); an e-invoice arrives with its fields already filled and
 * shows its classification here. Both are suggestions: every value stays editable.
 *
 * The arithmetic lives in the kernel (`core/lib/receipts.ts`), not here — the CLI and the web
 * UI need the same "net + VAT must equal gross" rule, and a second copy in a dialog is how the two
 * surfaces end up disagreeing about the same receipt.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import {
    deriveAmounts,
    type ReceiptMetadataInput,
    VAT_RATES,
    validateReceiptMetadata,
} from '../../../core/lib/receipts.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { confirmDialog } from './dialogs.ts';
import type { DmsDocument } from '../../../core/presenters/belege.ts';
import type { AppEntity } from '../entities.ts';
import { reads } from '../read/index.ts';
import {
    prefillFromLastInvoice,
    prefillReason,
    type PrefillRecord,
} from '../../../core/invoices/e-rechnung/prefill.ts';
import { herkunftSatz, suggestDokumentMuster } from '../../../core/dokumentregeln/regeln.ts';
import { ACCOUNTING_CATEGORY_OPTIONS } from '../../../core/lib/select-field-constants.ts';
import '../widgets/glossary-help.ts';
import type { BhGlossaryHelp } from '../widgets/glossary-help.ts';
import './rechnungsart-row.ts';
import type { BhRechnungsartRow } from './rechnungsart-row.ts';
import { markup } from './util.ts';
import { deDate, eur } from '../../../core/lib/format.ts';
import { parseGermanInput } from '../../../core/lib/parsing.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { phoneDialogScroller, phoneSizeDialog } from '../widgets/responsive.ts';
import Template from './beleg-metadaten-dialog.blp?template';

/** Report the outcome; the caller toasts it and reloads. */
export type MetadataResult = (message: string, changed: boolean) => void;

/** First entry of the category picker: no category. */
const NO_CATEGORY = '—';
const CATEGORIES: readonly string[] = [NO_CATEGORY, ...ACCOUNTING_CATEGORY_OPTIONS];

/** What the direction picker's entries mean, in the order of the template. */
const DIRECTIONS = [null, 'incoming', 'outgoing'] as const;

/** `1.234,56` and `1234.56` both mean the same thing; empty means "not set". */
function parseAmount(text: string): number | null | undefined {
    if (text.trim() === '') return null;
    // undefined = unparseable, refuse it. parseGermanInput is strict on purpose: a half-read
    // amount stored without complaint is the failure this dialog exists to prevent.
    return parseGermanInput(text) ?? undefined;
}

/** Money for an entry field: German decimal comma, no thousands separator. */
function formatAmount(value: number | null): string {
    return value == null ? '' : value.toFixed(2).replace('.', ',');
}

/** The entities in a sentence; by their ids when the names cannot be read, which must not hide the fact. */
function namesOf(ids: string[]): Promise<string> {
    return reads.entityNames(ids).catch(() => ids.join(', '));
}

export class BhBelegMetadatenDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhBelegMetadatenDialog',
                Template,
                InternalChildren: [
                    'scroller',
                    'identity',
                    'title_row',
                    'correspondent',
                    'invoice_number',
                    'created',
                    'date_found',
                    'direction',
                    'document_type',
                    'category',
                    'also_in',
                    'rule_help',
                    'origin_row',
                    'remember',
                    'kind',
                    'rate',
                    'net',
                    'vat',
                    'gross',
                    'gross_found',
                    'banner',
                ],
            },
            this,
        );
    }

    declare private _scroller: Gtk.ScrolledWindow;
    declare private _identity: Adw.PreferencesGroup;
    declare private _title_row: Adw.EntryRow;
    declare private _correspondent: Adw.EntryRow;
    declare private _invoice_number: Adw.EntryRow;
    declare private _created: Adw.EntryRow;
    declare private _date_found: Adw.ActionRow;
    declare private _direction: Adw.ComboRow;
    declare private _document_type: Adw.EntryRow;
    declare private _category: Adw.ComboRow;
    declare private _also_in: Adw.ActionRow;
    declare private _rule_help: BhGlossaryHelp;
    declare private _origin_row: Adw.ActionRow;
    declare private _remember: Adw.SwitchRow;
    declare private _kind: BhRechnungsartRow;
    declare private _rate: Adw.ComboRow;
    declare private _net: Adw.EntryRow;
    declare private _vat: Adw.EntryRow;
    declare private _gross: Adw.EntryRow;
    declare private _gross_found: Adw.ActionRow;
    declare private _banner: Adw.Banner;

    private readonly doc: DmsDocument;
    private readonly entity: AppEntity;
    private readonly done: MetadataResult;
    private readonly history: readonly PrefillRecord[];
    /** What the offers would fill in. */
    private readonly found = { date: '', gross: 0 };
    /** The picker's entries; a category outside the SKR03 list (typed into a rule) is kept, not blanked. */
    private readonly categories: readonly string[];

    constructor(
        doc: DmsDocument,
        entity: AppEntity,
        history: readonly PrefillRecord[],
        done: MetadataResult,
        narrowSource?: Gtk.Widget,
    ) {
        super();
        this.doc = doc;
        this.entity = entity;
        this.history = history;
        this.done = done;
        this.categories =
            doc.category && !CATEGORIES.includes(doc.category) ? [...CATEGORIES, doc.category] : CATEGORIES;
        this._category.set_model(Gtk.StringList.new([...this.categories]));
        this._rate.set_model(Gtk.StringList.new(VAT_RATES.map((r) => `${Math.round(r * 100)} %`)));
        this._rate.set_selected(VAT_RATES.indexOf(0.19));

        this.describe(doc);
        this.fillFrom(doc);
        this.applyPrefill(doc);
        void this.suggestFromText(doc);
        phoneDialogScroller(this._scroller, narrowSource ?? this);
        phoneSizeDialog(this, 800, narrowSource ?? this);
    }

    /** What the app knows about the receipt besides its fields. */
    private describe(doc: DmsDocument): void {
        this._identity.set_description(markup(doc.title ?? _('Untitled')));
        if (doc.alsoIn?.length) {
            void namesOf(doc.alsoIn).then((names) => {
                this._also_in.set_subtitle(markup(names));
                this._also_in.set_visible(true);
            });
        }
        this._rule_help.explain('dokumentregel');
        // Dokumentregeln (Idee 11): where the fields came from, if a rule set them.
        if (doc.ruleOrigin) {
            this._origin_row.set_title(markup(herkunftSatz(doc.ruleOrigin)));
            this._origin_row.set_visible(true);
        }
        this._kind.fill(doc);
    }

    private fillFrom(doc: DmsDocument): void {
        this._document_type.set_text(doc.documentType ?? '');
        this._category.set_selected(Math.max(0, this.categories.indexOf(doc.category ?? NO_CATEGORY)));
        this._title_row.set_text(doc.title ?? '');
        this._correspondent.set_text(doc.correspondent ?? '');
        this._invoice_number.set_text(doc.invoiceNumber ?? '');
        this._created.set_text(doc.created ?? '');
        this._direction.set_selected(Math.max(0, DIRECTIONS.indexOf(doc.direction ?? null)));
        this._net.set_text(formatAmount(doc.net));
        this._vat.set_text(formatAmount(doc.vat));
        this._gross.set_text(formatAmount(doc.gross));
    }

    /**
     * Suggest the VAT rate and the direction from this sender's last invoice — only for a receipt
     * that is not an e-invoice (those carry their own values) and only into fields still empty.
     */
    private applyPrefill(doc: DmsDocument): void {
        if (doc.invoiceKind === 'e-rechnung' || !doc.correspondent) return;
        const prefill = prefillFromLastInvoice(this.history, doc.correspondent, doc.id);
        if (!prefill) return;
        const parts: string[] = [];
        if (prefill.vatRate != null && doc.net == null && doc.vat == null && doc.gross == null) {
            const index = VAT_RATES.findIndex((r) => Math.abs(r - prefill.vatRate!) < 0.001);
            if (index >= 0) {
                this._rate.set_selected(index);
                parts.push(fmt(_('tax rate {rate} %'), { rate: Math.round(VAT_RATES[index] * 100) }));
            }
        }
        if (prefill.direction && doc.direction == null) {
            this._direction.set_selected(Math.max(0, DIRECTIONS.indexOf(prefill.direction)));
            parts.push(prefill.direction === 'incoming' ? _('incoming') : _('outgoing'));
        }
        if (parts.length > 0) {
            this._rate.set_subtitle(`${prefillReason(prefill, doc.correspondent)} (${parts.join(', ')})`);
        }
    }

    /** Offer the date and the amount the text names. Only a click takes them over; an e-invoice states its own. */
    private async suggestFromText(doc: DmsDocument): Promise<void> {
        if (doc.invoiceKind === 'e-rechnung') return;
        // Only an offer: without it the fields are typed as before.
        const found = await reads.receiptSuggestion(this.entity, doc.id).catch(() => null);
        if (found?.date && found.date.value !== doc.created) {
            this.found.date = found.date.value;
            this._date_found.set_title(markup(fmt(_('On the receipt: {date}'), { date: deDate(found.date.value) })));
            this._date_found.set_subtitle(markup(found.date.line));
            this._date_found.set_visible(true);
        }
        if (found?.gross && doc.gross == null) {
            this.found.gross = found.gross.value;
            this._gross_found.set_title(markup(fmt(_('On the receipt: {amount}'), { amount: eur(found.gross.value) })));
            this._gross_found.set_subtitle(markup(found.gross.line));
            this._gross_found.set_visible(true);
        }
    }

    private _onUseDate(): void {
        this._created.set_text(this.found.date);
        this._date_found.set_visible(false);
    }

    private _onUseGross(): void {
        this._gross.set_text(formatAmount(this.found.gross));
        this._gross_found.set_visible(false);
    }

    // ── Reading the form ──────────────────────────────────────────────────────────────────────

    /** Null when a field is unparseable — the caller reports which one rather than saving a NaN. */
    private readAmounts(): { net: number | null; vat: number | null; gross: number | null } | null {
        const net = parseAmount(this._net.get_text() ?? '');
        const vat = parseAmount(this._vat.get_text() ?? '');
        const gross = parseAmount(this._gross.get_text() ?? '');
        if (net === undefined || vat === undefined || gross === undefined) return null;
        return { net, vat, gross };
    }

    private selectedCategory(): string | null {
        const picked = this.categories[this._category.get_selected()];
        return picked && picked !== NO_CATEGORY ? picked : null;
    }

    private collect(): ReceiptMetadataInput | null {
        const amounts = this.readAmounts();
        if (!amounts) {
            this.warn(_('Amount is not a number — please check (comma as decimal separator).'));
            return null;
        }
        const text = (row: Adw.EntryRow): string | null => {
            const value = (row.get_text() ?? '').trim();
            return value === '' ? null : value;
        };
        return {
            title: text(this._title_row),
            correspondent: text(this._correspondent),
            invoiceNumber: text(this._invoice_number),
            created: text(this._created),
            direction: DIRECTIONS[this._direction.get_selected()] ?? null,
            documentType: text(this._document_type),
            category: this.selectedCategory(),
            ...amounts,
        };
    }

    // ── Actions ───────────────────────────────────────────────────────────────────────────────

    /** Complete the missing figure(s) from what is there, using the chosen rate. */
    private _onDerive(): void {
        const amounts = this.readAmounts();
        if (!amounts) {
            this.warn(_('Amount is not a number — please check (comma as decimal separator).'));
            return;
        }
        const rate = VAT_RATES[this._rate.get_selected()] ?? 0.19;
        const derived = deriveAmounts(amounts, rate);
        if (derived.net === amounts.net && derived.vat === amounts.vat && derived.gross === amounts.gross) {
            this.warn(_('Not enough information — enter at least one amount.'));
            return;
        }
        this._net.set_text(formatAmount(derived.net));
        this._vat.set_text(formatAmount(derived.vat));
        this._gross.set_text(formatAmount(derived.gross));
        this._banner.set_revealed(false);
    }

    private async _onSave(): Promise<void> {
        const input = this.collect();
        if (!input) return;

        // Validate BEFORE writing and show every problem at once — a save that reports one issue,
        // then another after the fix, is three round trips for one form.
        const problems = validateReceiptMetadata(input);
        if (problems.length > 0) {
            this.warn(problems.join(' '));
            return;
        }
        try {
            await runAction(
                'update_receipt_metadata',
                { entityId: this.entity.id, documentId: this.doc.id, patch: input },
                { origin: 'desktop' },
            );
            const message = this._remember.get_active() ? await this.rememberRule(input) : _('Receipt saved');
            this.done(message, true);
            this.close();
        } catch (err) {
            this.warn(fmt(_('Saving failed: {error}'), { error: errorText(err) }));
        }
    }

    private async _onDelete(): Promise<void> {
        const title = this.doc.title ?? _('Untitled');
        const keptBy = this.doc.alsoIn ?? [];
        const confirmed = await confirmDialog(
            this,
            keptBy.length > 0
                ? {
                      heading: _('Remove receipt from this entity?'),
                      body: fmt(
                          _(
                              '“{title}” is removed from {entity}, with the details entered here. The file stays with: {others}.',
                          ),
                          { title, entity: this.entity.name, others: await namesOf(keptBy) },
                      ),
                      confirmLabel: _('Remove'),
                      destructive: true,
                  }
                : {
                      heading: _('Delete receipt?'),
                      body: fmt(
                          _(
                              '“{title}” is deleted for good. Delete only files that do not belong here, such as a duplicate or a wrong upload. Business receipts have to be kept.',
                          ),
                          { title },
                      ),
                      confirmLabel: _('Delete for good'),
                      destructive: true,
                  },
        );
        if (!confirmed) return;
        try {
            await runAction(
                'delete_receipt',
                { entityId: this.entity.id, documentId: this.doc.id, expectKept: keptBy.length > 0 },
                { origin: 'desktop' },
            );
            this.done(keptBy.length > 0 ? _('Receipt removed from this entity') : _('Receipt deleted'), true);
            this.close();
        } catch (err) {
            this.warn(errorText(err));
        }
    }

    /** Store the saved values as a Dokumentregel for this sender; the sentence is the toast. */
    private async rememberRule(input: ReceiptMetadataInput): Promise<string> {
        const values = {
            correspondent: input.correspondent ?? null,
            documentType: input.documentType ?? null,
            category: input.category ?? null,
            direction: input.direction ?? null,
        };
        const muster = suggestDokumentMuster(values);
        if (!muster) return _('Receipt saved — a rule needs a correspondent');
        try {
            const { added, changed } = (await runAction(
                'remember_document_rule_from_document',
                { entityId: this.entity.id, doc: values, pattern: muster },
                { origin: 'desktop' },
            )) as { added: boolean; changed: boolean };
            if (added) return fmt(_('Receipt saved · rule for “{pattern}” remembered'), { pattern: muster });
            return changed
                ? fmt(_('Receipt saved · rule for “{pattern}” updated'), { pattern: muster })
                : fmt(_('Receipt saved · rule for “{pattern}” already existed'), { pattern: muster });
        } catch (err) {
            return fmt(_('Receipt saved — rule not remembered: {error}'), {
                error: errorText(err),
            });
        }
    }

    /** „Zurücknehmen": clear what the rule set on this receipt and say what applies then. */
    private async _onUndoRule(): Promise<void> {
        try {
            const { satz } = (await runAction(
                'undo_document_rule',
                { entityId: this.entity.id, documentId: this.doc.id },
                { origin: 'desktop' },
            )) as { satz: string };
            this.done(satz, true);
            this.close();
        } catch (err) {
            this.warn(fmt(_('Reverting failed: {error}'), { error: errorText(err) }));
        }
    }

    private warn(message: string): void {
        this._banner.set_title(markup(message));
        this._banner.set_revealed(true);
    }
}

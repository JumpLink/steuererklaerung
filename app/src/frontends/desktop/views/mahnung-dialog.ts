/**
 * The Mahnung draft (Idee 12): pick a stage, read the text, copy it / save it / open a mail draft in
 * the owner's own mail program — and only AFTER sending it there, mark the stage „Als versandt".
 *
 * The app sends nothing. The text is a read-only label (select + copy, or open the mail draft to
 * change it there): the draft stands for what the owner reviews, and a stage counts only once they
 * confirm it twice — the button, then the question.
 */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';
import { contactDisplayName } from '@steuererklaerung/store/model';

import type { MahnungEntwurfErgebnis } from '../../../core/actions/forderungen.ts';
import type { OffenerPosten } from '../../../core/invoices/forderungen.ts';
import { mahnstufe } from '../../../core/invoices/mahnung-text.ts';
import { runAction } from '../../../core/commands/catalog/run.ts';
import { deDate } from '../../../core/lib/format.ts';
import type { AppEntity } from '../entities.ts';
import { reads } from '../read/index.ts';
import { showToast } from '../toast.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { saveFileViaDialog } from './datei-oeffnen.ts';
import { LoadToken, markup } from './util.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import Template from './mahnung-dialog.blp?template';

const STUFEN: (1 | 2 | 3)[] = [1, 2, 3];

export class BhMahnungDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhMahnungDialog',
                Template,
                InternalChildren: ['invoice', 'level', 'status', 'subject', 'text', 'draft_actions'],
            },
            this,
        );
    }

    declare private _invoice: Adw.PreferencesGroup;
    declare private _level: Adw.ComboRow;
    declare private _status: Gtk.Label;
    declare private _subject: Gtk.Label;
    declare private _text: Gtk.Label;
    declare private _draft_actions: Gtk.Box;

    private readonly token = new LoadToken();
    private entity!: AppEntity;
    private posten!: OffenerPosten;
    private entwurf: MahnungEntwurfErgebnis | null = null;

    /** Called after a stage was marked as sent, so the list behind can re-read. */
    onChanged: () => void = () => {};

    openOver(parent: Gtk.Widget, entity: AppEntity, posten: OffenerPosten): void {
        this.entity = entity;
        this.posten = posten;
        this._invoice.set_title(
            markup(
                fmt(_('Invoice {number} · {customer}'), {
                    number: posten.nummer ?? posten.rechnungId,
                    customer: posten.kunde,
                }),
            ),
        );
        this._level.set_model(
            Gtk.StringList.new(STUFEN.map((s) => `${s} · ${mahnstufe(s).name} (${mahnstufe(s).ton})`)),
        );
        this._level.set_selected(STUFEN.indexOf(posten.naechsteStufe ?? 3));
        this._level.connect('notify::selected', () => void this.laden());
        this.present(parent);
        void this.laden();
    }

    private async laden(): Promise<void> {
        const token = this.token.next();
        this._draft_actions.set_sensitive(false);
        this._status.set_label(_('Drafting …'));
        try {
            const e = (await runAction(
                'draft_reminder',
                {
                    entityId: this.entity.id,
                    invoiceId: this.posten.rechnungId,
                    stage: STUFEN[this._level.get_selected()] ?? 1,
                },
                { origin: 'desktop' },
            )) as MahnungEntwurfErgebnis;
            if (token !== this.token.current) return;
            this.entwurf = e;
            this._subject.set_label(fmt(_('Subject: {value}'), { value: e.betreff }));
            this._text.set_label(e.text);
            this._status.set_label(
                fmt(_('Draft level {level} · payment deadline {date} · not sent'), {
                    level: e.stufe,
                    date: deDate(e.zahlungsfrist),
                }) + (e.schonVersandt ? ` · ${_('this level is already recorded as sent')}` : ''),
            );
            this._draft_actions.set_sensitive(true);
        } catch (err) {
            if (token !== this.token.current) return;
            this.entwurf = null;
            this._subject.set_label('');
            this._text.set_label('');
            this._status.set_label(errorText(err));
        }
    }

    private volltext(): string {
        return this.entwurf ? `Betreff: ${this.entwurf.betreff}\n\n${this.entwurf.text}` : '';
    }

    private _onCopy(): void {
        if (!this.entwurf) return;
        this.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(this.volltext()));
        showToast(_('Draft copied to the clipboard'));
    }

    private _onSaveFile(): void {
        const e = this.entwurf;
        if (!e) return;
        const name = `Mahnung-Stufe-${e.stufe}-${(e.nummer ?? e.rechnungId).replace(/[^A-Za-z0-9._-]/g, '_')}.txt`;
        saveFileViaDialog(this, name, new TextEncoder().encode(this.volltext()), _('Draft'));
    }

    private _onMailDraft(): void {
        void this.openMailDraft();
    }

    /** The owner's own mail program, with subject and text filled in — it is theirs to send. */
    private async openMailDraft(): Promise<void> {
        const e = this.entwurf;
        if (!e) return;
        const key = this.posten.kunde.trim().toLowerCase();
        const contacts = await reads.contacts(this.entity.id).catch(() => []);
        const an =
            contacts.find((c) => c.isCustomer && contactDisplayName(c).trim().toLowerCase() === key)?.email ?? '';
        const uri = `mailto:${encodeURIComponent(an)}?subject=${encodeURIComponent(e.betreff)}&body=${encodeURIComponent(e.text)}`;
        new Gtk.UriLauncher({ uri }).launch(this.get_root() as Gtk.Window | null, null, () => {});
    }

    private async _onMarkSent(): Promise<void> {
        const e = this.entwurf;
        if (!e) return;
        const sure = await confirmDialog(this, {
            heading: fmt(_('Mark level {level} as sent?'), { level: e.stufe }),
            body: fmt(
                _(
                    'The app sends nothing. Mark the {name} for invoice {number} only once you have sent it to the ' +
                        'customer yourself — then this level applies and the next one is due only after 14 days.',
                ),
                { name: mahnstufe(e.stufe).name, number: e.nummer ?? e.rechnungId },
            ),
            confirmLabel: _('Yes, I sent it'),
            cancelLabel: _('Not yet'),
        });
        if (!sure) return;
        try {
            await runAction(
                'mark_reminder_sent',
                { entityId: this.entity.id, invoiceId: this.posten.rechnungId, stage: e.stufe },
                { origin: 'desktop' },
            );
            showToast(
                fmt(_('Level {level} for {number} recorded as sent'), {
                    level: e.stufe,
                    number: e.nummer ?? e.rechnungId,
                }),
            );
            this.close();
            this.onChanged();
        } catch (err) {
            await errorDialog(this, _('Not saved'), errorText(err));
        }
    }
}

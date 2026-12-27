/**
 * <BhRechnungVersandDialog> — mail one invoice to the customer: edit the text, look at the
 * preview, confirm. Nothing is sent before that last confirmation.
 *
 * The account is the entity's own SMTP account, set up once under Einstellungen → Anbindungen →
 * E-Mail-Versand (host, port, user, sender in the manifest; the password in the keyring). This
 * dialog only reads it: it shows the sender, or, without a usable account, a way to the settings.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import type { OutgoingInvoiceDetail, OutgoingInvoiceSummary } from '../../../core/presenters/rechnungen.ts';
import {
    BUILTIN_TEMPLATE_ID,
    BUILTIN_TEMPLATE_NAME,
    mailPlaceholderHelp,
    unknownMailPlaceholders,
    type MailPlaceholder,
} from '../../../core/mail/invoice-mail.ts';
import {
    draftInvoiceMail,
    invoiceMailContext,
    type InvoiceMailFacts,
    type InvoiceMailSetup,
} from '../../../core/mail/invoice-mail-setup.ts';
import { deDateTime } from '../../../core/lib/format.ts';
import type { AppEntity } from '../entities.ts';
import { navigateTo } from '../nav.ts';
import { reads } from '../read/index.ts';
import { mailInvoice, mailPasswordStored, type InvoiceMail } from '../data/invoice-mail.ts';
import { showToast } from '../toast.ts';
import { confirmDialog, errorDialog } from './dialogs.ts';
import { _, fmt } from '../i18n.ts';
import { errorText } from '../error-text.ts';
import { BhTextRow } from './text-row.ts';
import Template from './rechnung-versand-dialog.blp?template';

const kib = (bytes: number): string => `${Math.max(1, Math.round(bytes / 1024))} KB`;

export class BhRechnungVersandDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhRechnungVersandDialog',
                Template,
                InternalChildren: [
                    'account_group',
                    'sender',
                    'no_account',
                    'message_group',
                    'mail_template',
                    'recipient',
                    'subject',
                    'text',
                    'warning',
                    'placeholders',
                    'history_group',
                    'preview',
                ],
            },
            this,
        );
    }

    declare private _account_group: Adw.PreferencesGroup;
    declare private _sender: Adw.ActionRow;
    declare private _no_account: Adw.ActionRow;
    declare private _message_group: Adw.PreferencesGroup;
    declare private _mail_template: Adw.ComboRow;
    declare private _recipient: Adw.EntryRow;
    declare private _subject: Adw.EntryRow;
    declare private _text: Gtk.TextBuffer;
    declare private _warning: Adw.ActionRow;
    declare private _placeholders: Adw.ExpanderRow;
    declare private _history_group: Adw.PreferencesGroup;
    declare private _preview: Adw.ButtonRow;

    private templateIds: string[] = [];
    private currentTemplate = BUILTIN_TEMPLATE_ID;
    private missing: string[] = [];
    /** The app fills the fields itself; that is no edit of the person. */
    private filling = false;
    private dirty = false;
    private lastFocus: 'subject' | 'text' = 'text';
    private setup!: InvoiceMailSetup;
    private entity!: AppEntity;
    private summary!: OutgoingInvoiceSummary;
    private passwordStored = false;
    private opener!: Gtk.Widget;
    private busy = false;
    /** Called after a send attempt reached the ledger — success or failure — so lists can reload. */
    onSent: (() => void) | null = null;

    /** Open the dialog for one invoice on a parent widget. */
    async openOver(
        parent: Gtk.Widget,
        entity: AppEntity,
        summary: OutgoingInvoiceSummary,
        detail: OutgoingInvoiceDetail | null,
    ): Promise<void> {
        this.opener = parent;
        this.entity = entity;
        this.summary = summary;
        try {
            this.setup = await reads.invoiceMailSetup(
                entity.id,
                { invoiceId: summary.id, invoiceNumber: summary.number },
                detail?.recipient?.email ?? null,
                entity.name,
            );
        } catch (err) {
            void errorDialog(parent, _('Cannot send'), errorText(err));
            return;
        }
        this.passwordStored = mailPasswordStored(entity.id);
        this.fillAccount();
        this.fillMessage();
        this.fillPlaceholders();
        this.fillHistory();
        this.present(parent);
        if (this.ready()) this._recipient.grab_focus();
    }

    /** Who sends, and whether the invoice went out before. */
    private fillAccount(): void {
        const { account, history, lastSent } = this.setup;
        const sentBefore = history.find((h) => h.result === 'sent');
        if (sentBefore)
            this._account_group.set_description(
                fmt(_('Caution: already sent on {date} to {recipients}'), {
                    date: deDateTime(sentBefore.at),
                    recipients: sentBefore.to.join(', '),
                }),
            );
        else if (lastSent)
            this._account_group.set_description(
                fmt(_('Last sent on {date} to {recipients}'), {
                    date: deDateTime(lastSent.sentAt),
                    recipients: lastSent.sentTo.join(', '),
                }),
            );
        this._sender.set_visible(this.ready());
        this._no_account.set_visible(!this.ready());
        if (account) this._sender.set_title(fmt(_('From: {sender} (SMTP)'), { sender: account.from }));
        this._no_account.set_title(
            account ? _('The sending account’s password is missing') : _('No sending account set up'),
        );
    }

    private fillMessage(): void {
        this._message_group.set_description(
            // markup-ok: numbers / catalogue text only
            fmt(_('Invoice {number} is attached as a PDF. Subject and text can be changed.'), {
                number: this.summary.number ?? '',
            }),
        );
        const { templates, templateId, recipient } = this.setup;
        this.templateIds = [BUILTIN_TEMPLATE_ID, ...templates.map((t) => t.id)];
        this.filling = true;
        this._mail_template.set_model(Gtk.StringList.new([BUILTIN_TEMPLATE_NAME, ...templates.map((t) => t.name)]));
        this._mail_template.set_selected(Math.max(0, this.templateIds.indexOf(templateId)));
        this.filling = false;
        this.currentTemplate = this.templateIds[this._mail_template.get_selected()];
        this._recipient.set_text(recipient);
        this.applyTemplate(this.currentTemplate);
    }

    private fillPlaceholders(): void {
        for (const [name, what] of Object.entries(mailPlaceholderHelp())) {
            const row = new Adw.ActionRow({ title: `{${name}}`, subtitle: what, activatable: true });
            row.connect('activated', () => this.insertPlaceholder(name as MailPlaceholder));
            this._placeholders.add_row(row);
        }
    }

    private fillHistory(): void {
        this._history_group.set_visible(this.setup.history.length > 0);
        for (const h of this.setup.history) {
            const sent = h.result === 'sent';
            this._history_group.add(
                new BhTextRow(
                    `${deDateTime(h.at)} · ${sent ? _('sent') : _('failed')}`,
                    sent ? fmt(_('to {recipients}'), { recipients: h.to.join(', ') }) : (h.error ?? ''),
                ),
            );
        }
    }

    private _onSetUpAccount(): void {
        this.close();
        navigateTo(this.opener, 'settings');
    }

    private _onSubjectFocus(): void {
        this.lastFocus = 'subject';
    }

    private _onTextFocus(): void {
        this.lastFocus = 'text';
    }

    /** The account is saved and its password is in the keyring. */
    private ready(): boolean {
        return !!this.setup.account && this.passwordStored;
    }

    private invoiceFacts(): InvoiceMailFacts {
        return {
            number: this.summary.number ?? '',
            total: this.summary.total ?? null,
            dueDate: this.summary.dueDate ?? null,
            issueDate: this.summary.issueDate ?? null,
            period:
                this.summary.performanceStart && this.summary.performanceEnd
                    ? { start: this.summary.performanceStart, end: this.summary.performanceEnd }
                    : null,
            url: this.summary.url,
        };
    }

    /** Draft subject and text from a template; marks the fields as untouched. */
    private applyTemplate(templateId: string): void {
        const mail = draftInvoiceMail(this.setup, this.invoiceFacts(), templateId);
        this.filling = true;
        this._subject.set_text(mail.subject);
        this._text.set_text(mail.text, -1);
        this.filling = false;
        this.dirty = false;
        this.missing = mail.missing;
        this.refreshWarning();
    }

    private async _onTemplateChosen(): Promise<void> {
        if (this.filling) return;
        const next = this.templateIds[this._mail_template.get_selected()];
        if (!next || next === this.currentTemplate) return;
        if (this.dirty) {
            const ok = await confirmDialog(this, {
                heading: _('Discard your changes?'),
                body: _('Subject and text were edited by hand. Another template discards those changes.'),
                confirmLabel: _('Discard'),
                destructive: true,
            });
            if (!ok) {
                this.filling = true;
                this._mail_template.set_selected(Math.max(0, this.templateIds.indexOf(this.currentTemplate)));
                this.filling = false;
                return;
            }
        }
        this.currentTemplate = next;
        this.applyTemplate(next);
    }

    private _onEdited(): void {
        if (this.filling) return;
        this.dirty = true;
        this.refreshWarning();
    }

    private currentText(): string {
        return this._text.get_text(this._text.get_start_iter(), this._text.get_end_iter(), false);
    }

    /** Unknown placeholders block sending; missing values are only reported. */
    private refreshWarning(): void {
        const unknown = unknownMailPlaceholders(`${this._subject.get_text()}\n${this.currentText()}`);
        const lines: string[] = [];
        if (unknown.length)
            lines.push(fmt(_('Unknown placeholders: {list}'), { list: unknown.map((u) => `{${u}}`).join(', ') }));
        if (this.missing.length && !this.dirty)
            lines.push(fmt(_('Missing values: {list}'), { list: this.missing.map((m) => `{${m}}`).join(', ') }));
        this._warning.set_visible(lines.length > 0);
        this._warning.set_subtitle(lines.join(' · '));
        this._preview.set_sensitive(this.ready() && unknown.length === 0);
    }

    private insertPlaceholder(name: MailPlaceholder): void {
        const token = `{${name}}`;
        if (this.lastFocus === 'subject') {
            const pos = this._subject.get_position();
            this._subject.insert_text(token, -1, pos);
            this._subject.set_position(pos + token.length);
        } else {
            this._text.insert_at_cursor(token, -1);
        }
    }

    private mail(): InvoiceMail {
        return {
            entityId: this.entity.id,
            invoiceId: this.summary.id,
            invoiceNumber: this.summary.number,
            to: this._recipient
                .get_text()
                .split(/[,;]/)
                .map((a) => a.trim())
                .filter(Boolean),
            subject: this._subject.get_text(),
            text: this.currentText(),
            context: invoiceMailContext(this.setup, this.invoiceFacts()),
        };
    }

    /** Build the preview, ask, and only then send — the single place `confirm: true` is set. */
    private async _onPreviewAndSend(): Promise<void> {
        if (this.busy) return;
        this.busy = true;
        let attempted = false;
        try {
            const mail = this.mail();
            const { account } = this.setup;
            const { preview: p } = await mailInvoice(mail, account, { confirm: false });
            const ok = await confirmDialog(this, {
                heading: _('Send invoice now?'),
                body: [
                    fmt(_('To: {value}'), { value: p.to.join(', ') }),
                    fmt(_('From: {value}'), { value: p.from }),
                    fmt(_('Subject: {value}'), { value: p.subject }),
                    fmt(_('Attachment: {file} ({size})'), {
                        file: p.attachment.filename,
                        size: kib(p.attachment.size),
                    }),
                    '',
                    p.text.length > 400 ? `${p.text.slice(0, 400)} …` : p.text,
                ].join('\n'),
                confirmLabel: _('Send'),
            });
            if (!ok) return;
            attempted = true;
            const sent = await mailInvoice(mail, account, { confirm: true });
            if (sent.status !== 'sent') return;
            if (sent.logError || sent.sentCopyWarning) {
                const parts: string[] = [];
                if (sent.logError)
                    parts.push(
                        fmt(_('The mail was sent. The note on the invoice could not be written: {error}'), {
                            error: sent.logError,
                        }),
                    );
                if (sent.sentCopyWarning) parts.push(sent.sentCopyWarning);
                await errorDialog(
                    this,
                    sent.logError && sent.sentCopyWarning
                        ? _('Sent, but with warnings')
                        : _('Sent, but with a warning'),
                    parts.join('\n\n'),
                );
            } else {
                showToast(_('Invoice sent'));
            }
            this.close();
        } catch (err) {
            await errorDialog(this, _('Sending failed'), errorText(err));
        } finally {
            this.busy = false;
            if (attempted) this.onSent?.();
        }
    }
}

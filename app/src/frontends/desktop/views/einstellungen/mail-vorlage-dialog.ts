/**
 * <BhMailVorlageDialog> — edits one mail template. Texts use the `{placeholders}` of
 * `core/mail/invoice-mail.ts`; the dialog lists them, and a click inserts one at the cursor.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { MailTemplate } from '../../../../core/config/index.ts';
import { mailPlaceholderHelp, unknownMailPlaceholders } from '../../../../core/mail/invoice-mail.ts';
import { _, fmt } from '../../i18n.ts';
import { errorDialog } from '../dialogs.ts';
import Template from './mail-vorlage-dialog.blp?template';

export type MailVorlage = Omit<MailTemplate, 'id'>;

export class BhMailVorlageDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhMailVorlageDialog',
                Template,
                InternalChildren: ['template_name', 'du_subject', 'du_body', 'sie_subject', 'sie_body', 'placeholders'],
            },
            this,
        );
    }

    declare private _template_name: Adw.EntryRow;
    declare private _du_subject: Adw.EntryRow;
    declare private _du_body: Gtk.TextBuffer;
    declare private _sie_subject: Adw.EntryRow;
    declare private _sie_body: Gtk.TextBuffer;
    declare private _placeholders: Adw.ExpanderRow;

    /** The text edited last; a placeholder goes there. */
    private edited: Gtk.TextBuffer;

    /** `existing` null writes a new template. */
    constructor(
        existing: MailTemplate | null,
        private readonly done: (template: MailVorlage) => void,
    ) {
        super();
        this.edited = this._du_body;
        for (const [key, subtitle] of Object.entries(mailPlaceholderHelp())) {
            const placeholder = `{${key}}`;
            const row = new Adw.ActionRow({ title: placeholder, subtitle, activatable: true });
            row.connect('activated', () => this.edited.insert_at_cursor(placeholder, -1));
            this._placeholders.add_row(row);
        }
        if (existing) this.fill(existing);
    }

    private fill(template: MailTemplate): void {
        this.set_title(_('Edit template'));
        this._template_name.set_text(template.name);
        this._du_subject.set_text(template.subject);
        this._du_body.set_text(template.body, -1);
        this._sie_subject.set_text(template.subjectSie ?? '');
        this._sie_body.set_text(template.bodySie ?? '', -1);
    }

    private _onDuFocus(): void {
        this.edited = this._du_body;
    }

    private _onSieFocus(): void {
        this.edited = this._sie_body;
    }

    private _onApply(): void {
        const name = this._template_name.get_text().trim();
        const subject = this._du_subject.get_text().trim();
        const body = this._du_body.text.trim();
        const subjectSie = this._sie_subject.get_text().trim();
        const bodySie = this._sie_body.text.trim();
        if (!name || !subject || !body) {
            void errorDialog(this, _('Template incomplete'), _('Name, subject and text (du) are required.'));
            return;
        }
        const unknown = unknownMailPlaceholders([name, subject, body, subjectSie, bodySie].join('\n'));
        if (unknown.length) {
            void errorDialog(
                this,
                _('Unknown placeholders'),
                fmt(_('{names} do not exist. Such a template cannot be sent.'), {
                    names: unknown.map((u) => `{${u}}`).join(', '),
                }),
            );
            return;
        }
        this.done({ name, subject, body, ...(subjectSie ? { subjectSie } : {}), ...(bodySie ? { bodySie } : {}) });
        this.close();
    }
}

/**
 * What leaves the computer when somebody uses the assistant, in one place: the short text beside the switch
 * (welcome, settings) and the page behind "What is sent?". The long form is `docs/privacy.md`, section 5; a
 * change to one is a change to both.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';

import { _ } from '../i18n.ts';
import { localizedSitePageUrl } from './support-dialog.ts';

/** Beside the switch: what goes out, to whom, and that nothing happens without a message. */
export function assistantPrivacyShort(): string {
    return _(
        'When you ask something, your question and what the assistant looks up to answer it go to the AI provider ' +
            'you choose. This can include names, amounts and account numbers. Nothing is sent before you ask.',
    );
}

function paragraph(title: string, text: string): Gtk.Widget {
    const box = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: 6 });
    box.append(new Gtk.Label({ label: title, xalign: 0, wrap: true, css_classes: ['heading'] }));
    box.append(new Gtk.Label({ label: text, xalign: 0, wrap: true, selectable: true }));
    return box;
}

/** The page behind "What is sent?". */
export function presentAssistantPrivacy(parent: Gtk.Widget): void {
    const column = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 24,
        margin_top: 18,
        margin_bottom: 24,
        margin_start: 18,
        margin_end: 18,
    });
    column.append(
        paragraph(
            _('What goes out'),
            _(
                'Your question, and what the assistant looks up in this app to answer it: bookings, invoices, the ' +
                    'text of documents, figures of your tax returns. This can include names, addresses, account ' +
                    'numbers and tax numbers. Nothing is sent before you ask.',
            ),
        ),
    );
    column.append(
        paragraph(
            _('Who receives it'),
            _(
                'The AI provider you choose: the one you connect here, or the one of an agent you already use on ' +
                    'this computer. It handles the data under its own terms, so read them first. The developer of ' +
                    'this app receives nothing.',
            ),
        ),
    );
    column.append(
        paragraph(
            _('What stays here'),
            _(
                'The assistant can only use the functions of this app. It cannot read other files, run other ' +
                    'programs or open websites. It never gets your passwords or PINs, and it cannot submit ' +
                    'anything to ELSTER; only you can. Your conversations are stored in this app’s own folder on ' +
                    'this computer and are part of your backups.',
            ),
        ),
    );
    column.append(
        paragraph(
            _('Other functions with AI'),
            _(
                'If you let AI read an invoice or sort documents, the text of those documents goes to the same ' +
                    'provider. All of it can also be done by hand.',
            ),
        ),
    );
    const more = new Gtk.LinkButton({ uri: localizedSitePageUrl('privacy'), label: _('Full privacy policy') });
    more.set_halign(Gtk.Align.START);
    column.append(more);

    const view = new Adw.ToolbarView({
        content: new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true,
            child: new Adw.Clamp({ maximum_size: 560, child: column }),
        }),
    });
    view.add_top_bar(new Adw.HeaderBar());
    new Adw.Dialog({ title: _('What Is Sent?'), content_width: 520, child: view }).present(parent);
}

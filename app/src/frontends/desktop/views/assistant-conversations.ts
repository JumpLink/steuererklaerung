/**
 * The stored conversations with the assistant: read one again, go on with it, or delete it. They hold the text of
 * questions about this person's tax data, so deleting them has to be possible in the app and has to be complete.
 */

import Adw from '@girs/adw-1';
import Gtk from '@girs/gtk-4.0';

import type { SessionStore } from '@lotsman/session';

import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { confirmDialog } from './dialogs.ts';
import { plainActionRow } from './plain-rows.ts';

export interface ConversationHooks {
    /** Whether there is a chat to show one in; without an agent there is none yet. */
    canOpen(): boolean;
    open(id: string): void;
    /** Called before a conversation is deleted, so that the chat lets go of it. */
    beforeRemove(id: string): void;
}

export function presentConversations(parent: Gtk.Widget, store: SessionStore, hooks: ConversationHooks): void {
    const page = new Adw.PreferencesPage();
    const view = new Adw.ToolbarView({ content: page });
    view.add_top_bar(new Adw.HeaderBar());
    const dialog = new Adw.Dialog({ title: _('Conversations'), content_width: 480, content_height: 560, child: view });
    let group: Adw.PreferencesGroup | null = null;

    const remove = (ids: readonly string[]): void => {
        try {
            const gone: string[] = [];
            for (const id of ids) {
                hooks.beforeRemove(id);
                gone.push(...store.remove(id));
            }
            const left = store.removeFromCopies(gone);
            if (left.length > 0) showToast(fmt(_('A copy is left in {files}'), { files: left.join(', ') }), 8);
        } catch (err) {
            showToast(fmt(_('Not deleted: {error}'), { error: errorText(err) }), 6);
        }
        draw();
    };

    const draw = (): void => {
        if (group) page.remove(group);
        // A helper an agent started is part of the conversation it belongs to.
        const heads = store.heads().filter((head) => !head.agentChild);
        group = new Adw.PreferencesGroup({
            description:
                heads.length === 0
                    ? _('There are no conversations yet.')
                    : _('Stored only on this computer and in your backups.'),
        });
        for (const head of heads) {
            const day = new Date(head.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
            const row = plainActionRow({
                title: head.label,
                subtitle: head.hostOnly ? day : `${day} · ${_('can be read, not continued')}`,
                titleLines: 2,
                activatable: hooks.canOpen(),
            });
            row.connect('activated', () => {
                dialog.close();
                hooks.open(head.id);
            });
            const bin = new Gtk.Button({
                icon_name: 'user-trash-symbolic',
                tooltip_text: _('Delete conversation'),
                valign: Gtk.Align.CENTER,
                css_classes: ['flat'],
            });
            bin.connect('clicked', () => {
                void confirmDialog(dialog, {
                    heading: _('Delete this conversation?'),
                    body: _('It cannot be restored. Backups you already made still contain it.'),
                    confirmLabel: _('Delete'),
                    destructive: true,
                }).then((yes) => yes && remove([head.id]));
            });
            row.add_suffix(bin);
            group.add(row);
        }
        if (heads.length > 1) {
            const all = new Gtk.Button({
                label: _('Delete all…'),
                css_classes: ['destructive-action', 'pill'],
                halign: Gtk.Align.CENTER,
                margin_top: 24,
            });
            all.connect('clicked', () => {
                void confirmDialog(dialog, {
                    heading: _('Delete all conversations?'),
                    body: _('They cannot be restored. Backups you already made still contain them.'),
                    confirmLabel: _('Delete all'),
                    destructive: true,
                }).then((yes) => yes && remove(heads.map((head) => head.id)));
            });
            group.add(all);
        }
        page.add(group);
    };

    draw();
    dialog.present(parent);
}

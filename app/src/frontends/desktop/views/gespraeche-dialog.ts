/**
 * <BhGespraecheDialog> — the stored conversations with the assistant: read one again, go on with it, or
 * delete it. They hold the text of questions about this person's tax data, so deleting them has to be
 * possible in the app and has to be complete.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';
import type { SessionStore } from '@lotsman/session';

import { errorText } from '../error-text.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import { confirmDialog } from './dialogs.ts';
import { BhGespraechRow } from './gespraech-row.ts';
import Template from './gespraeche-dialog.blp?template';
import { GroupRows } from './util.ts';

export interface ConversationHooks {
    /** Whether there is a chat to show one in; without an agent there is none yet. */
    canOpen(): boolean;
    open(id: string): void;
    /** Called before a conversation is deleted, so that the chat lets go of it. */
    beforeRemove(id: string): void;
}

export class BhGespraecheDialog extends Adw.Dialog {
    static {
        GObject.registerClass(
            { GTypeName: 'BhGespraecheDialog', Template, InternalChildren: ['conversations', 'delete_all'] },
            this,
        );
    }

    declare private _conversations: Adw.PreferencesGroup;
    declare private _delete_all: Gtk.Button;

    private readonly listRows: GroupRows;

    constructor(
        private readonly store: SessionStore,
        private readonly hooks: ConversationHooks,
    ) {
        super();
        this.listRows = new GroupRows(this._conversations);
        this.fill();
    }

    /** A helper an agent started is part of the conversation it belongs to. */
    private heads(): ReturnType<SessionStore['heads']> {
        return this.store.heads().filter((head) => !head.agentChild);
    }

    private fill(): void {
        const heads = this.heads();
        this._conversations.set_description(
            heads.length === 0
                ? _('There are no conversations yet.')
                : _('Stored only on this computer and in your backups.'),
        );
        this.listRows.fill(
            heads.map((head) => {
                const row = new BhGespraechRow(head, () => void this.askRemove(head.id));
                row.set_activatable(this.hooks.canOpen());
                row.connect('activated', () => {
                    this.close();
                    this.hooks.open(head.id);
                });
                return row;
            }),
        );
        this._delete_all.set_visible(heads.length > 1);
    }

    private async askRemove(id: string): Promise<void> {
        const yes = await confirmDialog(this, {
            heading: _('Delete this conversation?'),
            body: _('It cannot be restored. Backups you already made still contain it.'),
            confirmLabel: _('Delete'),
            destructive: true,
        });
        if (yes) this.removeStored([id]);
    }

    private async _onDeleteAll(): Promise<void> {
        const ids = this.heads().map((head) => head.id);
        const yes = await confirmDialog(this, {
            heading: _('Delete all conversations?'),
            body: _('They cannot be restored. Backups you already made still contain them.'),
            confirmLabel: _('Delete all'),
            destructive: true,
        });
        if (yes) this.removeStored(ids);
    }

    private removeStored(ids: readonly string[]): void {
        try {
            const gone: string[] = [];
            for (const id of ids) {
                this.hooks.beforeRemove(id);
                gone.push(...this.store.remove(id));
            }
            const left = this.store.removeFromCopies(gone);
            if (left.length > 0) showToast(fmt(_('A copy is left in {files}'), { files: left.join(', ') }), 8);
        } catch (err) {
            showToast(fmt(_('Not deleted: {error}'), { error: errorText(err) }), 6);
        }
        this.fill();
    }
}

/** <BhGespraechRow> — one stored conversation with the assistant: open it, or delete it. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type { SessionStore } from '@lotsman/session';

import { _ } from '../i18n.ts';
import Template from './gespraech-row.blp?template';

type ConversationHead = ReturnType<SessionStore['heads']>[number];

export class BhGespraechRow extends Adw.ActionRow {
    static {
        GObject.registerClass({ GTypeName: 'BhGespraechRow', Template }, this);
    }

    constructor(
        head: ConversationHead,
        private readonly onDelete: () => void,
    ) {
        super();
        const day = new Date(head.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
        this.set_title(head.label);
        this.set_subtitle(head.hostOnly ? day : `${day} · ${_('can be read, not continued')}`);
    }

    private _onDelete(): void {
        this.onDelete();
    }
}

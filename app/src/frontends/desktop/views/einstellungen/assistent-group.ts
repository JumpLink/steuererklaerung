/** <BhAssistentGroup> — Einstellungen: the app's own assistant, for somebody who switched it on (BhAllgemeinGroup). */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { engineConnection, probeEngine } from '../../../../core/actions/assistant/engine-status.ts';
import { isAssistantEnabled } from '../../../../core/config/index.ts';
import type { AssistantAutonomy } from '../../../../core/config/schema/app-settings.ts';
import type { AppSettings } from '../../data/settings.ts';
import { _ } from '../../i18n.ts';
import Template from './assistent-group.blp?template';
import type { Formular } from './formular.ts';

/** In the order of the choices in the template (ADR 0008). */
const AUTONOMY: readonly AssistantAutonomy[] = ['autonomous', 'confirm-writes', 'read-only', 'full'];

export class BhAssistentGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAssistentGroup',
                Template,
                InternalChildren: ['connection', 'test', 'autonomy'],
            },
            this,
        );
    }

    declare private _connection: Adw.ActionRow;
    declare private _test: Gtk.Button;
    declare private _autonomy: Adw.ComboRow;

    /** Counts what was asked: the answer to an older question does not replace a newer one. */
    private asked = 0;

    fill(form: Formular, settings: AppSettings): void {
        form.choice(this._autonomy, AUTONOMY.indexOf(settings.assistant.autonomy), (i) => {
            settings.assistant.autonomy = AUTONOMY[i] ?? 'autonomous';
        });
        this.refresh();
    }

    /** It asks and starts nothing while the assistant is off. */
    refresh(): void {
        this.set_visible(isAssistantEnabled());
        if (this.get_visible()) void this.showConnection();
    }

    /** "Nobody is logged in" is usual on a fresh installation, and to be read before a question fails. */
    private async showConnection(): Promise<void> {
        const mine = ++this.asked;
        this._connection.set_subtitle(_('Looking …'));
        const connection = await engineConnection();
        if (mine !== this.asked) return;
        const text = {
            connected: _('An AI provider is connected.'),
            none: _('No AI provider is connected yet. Open the assistant to connect one.'),
            'no-agent': _('The assistant is not set up yet. Open it to begin.'),
            unknown: _('Not tested yet.'),
        };
        this._connection.set_subtitle(text[connection]);
    }

    private async _onTest(): Promise<void> {
        const mine = ++this.asked;
        this._test.set_sensitive(false);
        this._test.set_label(_('Testing …'));
        try {
            const result = await probeEngine();
            if (mine === this.asked) this._connection.set_subtitle(result.message);
        } finally {
            this._test.set_sensitive(true);
            this._test.set_label(_('Test connection'));
        }
    }

    private _onProviders(): void {
        this.activate_action('win.assistant-providers', null);
    }

    private _onConversations(): void {
        this.activate_action('win.assistant-conversations', null);
    }
}

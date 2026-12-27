/**
 * <BhAllgemeinGroup> — Einstellungen: demo or own data, the welcome, the AI assistant.
 *
 * These are settings of the person, not of the manifest: on a first run and in the demo there is none, and
 * the modes must still switch. The window owns the switch itself (its question and the restart).
 */

import Adw from '@girs/adw-1';
import GLib from '@girs/glib-2.0';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import { runAction } from '../../../../core/commands/catalog/run.ts';
import { mayRun } from '../../../../core/config/abilities.ts';
import { assistantOffered } from '../../../../core/config/assistant-offered.ts';
import type { GeneralSettings } from '../../../../core/presenters/einstellungen.ts';
import { errorText } from '../../error-text.ts';
import { _ } from '../../i18n.ts';
import { showToast } from '../../toast.ts';
import { assistantPrivacyShort } from '../assistant-privacy.ts';
import Template from './allgemein-group.blp?template';

export class BhAllgemeinGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhAllgemeinGroup',
                Template,
                InternalChildren: ['data', 'switch_mode', 'welcome', 'assistant'],
            },
            this,
        );
    }

    declare private _data: Adw.ActionRow;
    declare private _switch_mode: Gtk.Button;
    declare private _welcome: Adw.ButtonRow;
    declare private _assistant: Adw.SwitchRow;

    /** The assistant was switched on or off, and that is stored. */
    onAssistantChanged: ((on: boolean) => void) | null = null;

    private demo = false;
    private filling = false;

    constructor() {
        super();
        for (const part of [this._switch_mode, this._welcome]) part.set_visible(mayRun('patch_user_settings'));
        // A build without the assistant offers no switch for it: an off switch is still an offer.
        this._assistant.set_visible(assistantOffered());
        this._assistant.set_subtitle(assistantPrivacyShort());
        this._assistant.connect('notify::active', () => {
            if (!this.filling) void this.saveAssistant(this._assistant.get_active());
        });
    }

    fill({ demo, demoAvailable, assistantEnabled }: GeneralSettings): void {
        this.demo = demo;
        this.showMode(demoAvailable);
        this.filling = true;
        this._assistant.set_active(assistantEnabled);
        this.filling = false;
    }

    private showMode(demoAvailable: boolean): void {
        const noDemo = !this.demo && !demoAvailable;
        this._switch_mode.set_label(this.demo ? _('Use my own data') : _('Try the demo'));
        this._switch_mode.set_sensitive(!noDemo);
        if (this.demo) this._data.set_subtitle(_('Demo data — fictional examples'));
        else if (noDemo) this._data.set_subtitle(_('Your own data — this installation ships no demo data'));
        else this._data.set_subtitle(_('Your own data'));
    }

    private _onSwitchMode(): void {
        this.activate_action('win.switch-mode', GLib.Variant.new_string(this.demo ? 'own' : 'demo'));
    }

    private _onWelcome(): void {
        this.activate_action('win.welcome', null);
    }

    /** The window reads the setting again, so it is told once the setting is written. */
    private async saveAssistant(on: boolean): Promise<void> {
        try {
            await runAction('patch_user_settings', { patch: { aiAssistant: on } }, { origin: 'desktop' });
            this.activate_action('win.assistant-preference', null);
            this.onAssistantChanged?.(on);
        } catch (err) {
            showToast(errorText(err), 6);
        }
    }
}

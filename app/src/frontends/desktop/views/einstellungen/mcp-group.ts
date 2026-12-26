/** <BhMcpGroup> — Einstellungen: whether assistants from outside may connect, and whether they may write. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { AppSettings } from '../../data/settings.ts';
import { BhMcpClientsDialog } from '../mcp-clients-dialog.ts';
import type { Formular } from './formular.ts';
import Template from './mcp-group.blp?template';

export class BhMcpGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhMcpGroup', Template, InternalChildren: ['server', 'writing'] }, this);
    }

    declare private _server: Adw.SwitchRow;
    declare private _writing: Adw.SwitchRow;

    fill(form: Formular, settings: AppSettings): void {
        form.toggle(this._server, settings.mcp.enabled, (on) => (settings.mcp.enabled = on));
        form.toggle(this._writing, settings.mcp.allowWrite, (on) => (settings.mcp.allowWrite = on));
    }

    private _onConnect(): void {
        new BhMcpClientsDialog().present(this);
    }
}

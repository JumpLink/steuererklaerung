/**
 * "Connect an external agent" — the config snippet each MCP client wants for THIS installation,
 * ready to copy. The formats live in core/actions/mcp-clients.ts, the facts about the installation in
 * self-launch.ts.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { agentClientSnippets } from '../self-launch.ts';
import { BhMcpClientGroup } from './mcp-client-group.ts';
import Template from './mcp-clients-dialog.blp?template';

export class BhMcpClientsDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhMcpClientsDialog', Template, InternalChildren: ['page'] }, this);
    }

    declare private _page: Adw.PreferencesPage;

    constructor() {
        super();
        for (const client of agentClientSnippets()) this._page.add(new BhMcpClientGroup(client));
    }
}

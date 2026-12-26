/**
 * "Connect an external agent" — the config snippet each MCP client wants for THIS installation,
 * ready to copy. The formats live in core/actions/mcp-clients.ts; here only the installation facts
 * (Flatpak, launcher on PATH, the bundle we run from) are looked up and shown.
 */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import { mcpClientSnippets, resolveMcpLaunch } from '../../../core/actions/mcp-clients.ts';
import { currentMcpInstallation, currentMcpPlatform } from '../self-launch.ts';
import { BhMcpClientGroup } from './mcp-client-group.ts';
import Template from './mcp-clients-dialog.blp?template';

export class BhMcpClientsDialog extends Adw.Dialog {
    static {
        GObject.registerClass({ GTypeName: 'BhMcpClientsDialog', Template, InternalChildren: ['page'] }, this);
    }

    declare private _page: Adw.PreferencesPage;

    constructor() {
        super();
        // Deliberately WITHOUT `readOnly`: the person registers this client themselves, so
        // `mcp.allowWrite` is their decision about it (core/config/mcp-readonly.ts).
        for (const client of mcpClientSnippets(resolveMcpLaunch(currentMcpInstallation()), currentMcpPlatform()))
            this._page.add(new BhMcpClientGroup(client));
    }
}

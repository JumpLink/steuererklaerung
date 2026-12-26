/** <BhMcpClientGroup> — what one program needs to be told to use the MCP server, ready to copy. */

import Adw from '@girs/adw-1';
import Gdk from '@girs/gdk-4.0';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { McpClientSnippet } from '../../../core/actions/mcp-clients.ts';
import { _, fmt } from '../i18n.ts';
import { showToast } from '../toast.ts';
import Template from './mcp-client-group.blp?template';
import { markup } from './util.ts';

export class BhMcpClientGroup extends Adw.PreferencesGroup {
    static {
        GObject.registerClass({ GTypeName: 'BhMcpClientGroup', Template, InternalChildren: ['docs', 'snippet'] }, this);
    }

    declare private _docs: Gtk.LinkButton;
    declare private _snippet: Gtk.Label;

    constructor(private readonly client: McpClientSnippet) {
        super();
        this.set_title(markup(client.name));
        this.set_description(
            markup(client.kind === 'shell' ? _('Run in a terminal') : fmt(_('Add to {file}'), { file: client.target })),
        );
        this._docs.set_uri(client.docsUrl);
        this._snippet.set_label(client.text);
    }

    private _onCopy(): void {
        this.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(this.client.text));
        showToast(fmt(_('Copied for {client}'), { client: this.client.name }));
    }
}

/** <BhVerbindungenGeprueftDialog> — which of the services the app talks to answer. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';

import type { checkApiConnections } from '../../../core/actions/check-apis.ts';
import { _ } from '../i18n.ts';
import Template from './verbindungen-geprueft-dialog.blp?template';

export class BhVerbindungenGeprueftDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhVerbindungenGeprueftDialog', Template }, this);
    }

    constructor({ ok, services }: Awaited<ReturnType<typeof checkApiConnections>>) {
        super();
        this.set_heading(ok ? _('All connections reachable') : _('Not all connections reachable'));
        this.set_body(
            services.map((s) => `${s.ok ? '✓' : '✗'}  ${s.name}${s.message ? ` — ${s.message}` : ''}`).join('\n'),
        );
    }
}

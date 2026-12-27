/** <BhKontoTrennenDialog> — asks what happens to the bookings of an account that is disconnected. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import type { ConnectionInfo, RemoveMode } from '../../../core/presenters/konten.ts';
import { _n, fmt } from '../i18n.ts';
import Template from './konto-trennen-dialog.blp?template';
import { sourceLabel } from './konto-worte.ts';

export class BhKontoTrennenDialog extends Adw.AlertDialog {
    static {
        GObject.registerClass({ GTypeName: 'BhKontoTrennenDialog', Template }, this);
    }

    /** What the person chose, or null when they cancelled. */
    ask(parent: Gtk.Widget, account: ConnectionInfo): Promise<RemoveMode | null> {
        const { live, ref, count: n } = account;
        this.set_body(
            fmt(
                _n(
                    '{source} · {ref} — {n} transaction. What should happen?',
                    '{source} · {ref} — {n} transactions. What should happen?',
                    n,
                ),
                { source: sourceLabel(account), ref, n },
            ),
        );
        // A file is not synced, so there is nothing to stop.
        if (!live) this.remove_response('stop-sync');
        return new Promise((resolve) => {
            this.choose(parent, null, (_source, res) => {
                const answer = this.choose_finish(res);
                resolve(answer === 'stop-sync' || answer === 'delete-all' ? answer : null);
            });
        });
    }
}

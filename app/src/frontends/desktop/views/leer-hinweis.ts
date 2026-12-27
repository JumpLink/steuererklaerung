/**
 * <BhLeerHinweis> — "there is nothing here", with the thing to do about it.
 *
 * A grey row "No bookings in this view" is accurate and useless: it reads the same on the first
 * launch, when the answer is "connect an account", as under a filter that matched nothing, when it is
 * "widen the filter". A fresh install is ALL empty lists, so each of them says what to do next.
 *
 * Its words stand in the view's template, and so does its button, as a child:
 *
 *     $BhLeerHinweis nothing_yet {
 *       icon-name: "folder-symbolic";
 *       title: _("No projects yet");
 *       description: _("…");
 *
 *       Gtk.Button { … }
 *     }
 *
 * Deliberately not an `Adw.StatusPage`: inside a PreferencesGroup that is a full-height hero where a
 * row is expected.
 */

import GObject from '@girs/gobject-2.0';
import Gtk from '@girs/gtk-4.0';

import Template from './leer-hinweis.blp?template';

const text = (name: string, blurb: string): GObject.ParamSpec =>
    GObject.ParamSpec.string(name, name, blurb, GObject.ParamFlags.READWRITE, '');

export class BhLeerHinweis extends Gtk.Box {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhLeerHinweis',
                Template,
                Properties: {
                    'icon-name': text('icon-name', 'The icon above the words'),
                    title: text('title', 'What is not there'),
                    description: text('description', 'What that means'),
                },
            },
            this,
        );
    }

    declare icon_name: string;
    declare title: string;
    declare description: string;
}

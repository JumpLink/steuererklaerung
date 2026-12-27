/** <BhHerleitungPage> — one page of the derivation dialog: loading, a failure, or its content. */

import Adw from '@girs/adw-1';
import GObject from '@girs/gobject-2.0';
import type Gtk from '@girs/gtk-4.0';

import Template from './herleitung-page.blp?template';
import { LoadToken, loadIntoStack } from './util.ts';

export class BhHerleitungPage extends Adw.NavigationPage {
    static {
        GObject.registerClass(
            {
                GTypeName: 'BhHerleitungPage',
                Template,
                InternalChildren: ['stack', 'error_page', 'loading_label'],
            },
            this,
        );
    }

    declare private _stack: Gtk.Stack;
    declare private _error_page: Adw.StatusPage;
    declare private _loading_label: Gtk.Label;

    private readonly token = new LoadToken();

    /** Show something that is there already. */
    showContent(content: Gtk.Widget): this {
        const existing = this._stack.get_child_by_name('content');
        if (existing) this._stack.remove(existing);
        this._stack.add_named(content, 'content');
        this._stack.set_visible_child_name('content');
        return this;
    }

    /** Load what the page needs, then show it. Calling it again replaces the content. */
    load<T>(words: { loading: string; failed: string }, load: () => Promise<T>, show: (data: T) => Gtk.Widget): void {
        this._loading_label.set_label(words.loading);
        loadIntoStack({
            stack: this._stack,
            errorPage: this._error_page,
            token: this.token,
            errorContext: words.failed,
            load,
            fill: (data) => void this.showContent(show(data)),
        });
    }
}

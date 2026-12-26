// What GTK widget a widget of ours is: `BhAmountNextRow` → `AdwActionRow`.
//
// The tree dump names a widget by its own class. A script asks for "the row that says …", and whether
// that row is a plain AdwActionRow or a template of ours is no business of the script. The templates
// say it: `template $BhAmountNextRow: Adw.ActionRow`.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const VIEWS = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .resolve_relative_path('src/frontends/desktop');

const parents = new Map();

function read(dir) {
    const entries = dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
    for (let info = entries.next_file(null); info; info = entries.next_file(null)) {
        const file = dir.get_child(info.get_name());
        if (info.get_file_type() === Gio.FileType.DIRECTORY) read(file);
        else if (info.get_name().endsWith('.blp')) {
            const source = new TextDecoder().decode(GLib.file_get_contents(file.get_path())[1]);
            const [, name, parent] = source.match(/^template \$(\w+)\s*:\s*\$?([\w.]+)/m) ?? [];
            if (name) parents.set(name, parent.replace('.', ''));
        }
    }
}
read(VIEWS);

/** The GTK or Adwaita type `type` is made from; the type itself when it is not one of ours. */
export function gtkType(type) {
    const parent = parents.get(type);
    return parent ? gtkType(parent) : type;
}

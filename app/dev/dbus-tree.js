// Print the widgets of a running, devtools-enabled Steuererklärung as an outline: one line per visible
// widget with its size, CSS classes and words.
//
//   gjs -m dbus-tree.js <dest> <object-path>
//
// Companion to dbus-shot.js, used by screenshot.sh's STEUER_SHOT_TREE. A picture ends at the edge of the
// window; the outline also holds what has to be scrolled to. Two outlines of the same view, from before and
// after a change, are compared with `diff`.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import system from 'system';

const [dest, path] = ARGV;
if (!path) {
    printerr('usage: dbus-tree.js <dest> <object-path>');
    system.exit(1);
}
const bus = Gio.bus_get_sync(Gio.BusType.SESSION, null);

function call(method, args) {
    const reply = bus.call_sync(
        dest,
        path,
        'org.gjsify.Devtools',
        method,
        args,
        GLib.VariantType.new('(s)'),
        Gio.DBusCallFlags.NONE,
        12000,
        null,
    );
    return JSON.parse(reply.get_child_value(0).get_string()[0]);
}

/** Where each kind of widget keeps what a person reads or can do with it. */
const WORDS = {
    GtkLabel: ['label', 'lines'],
    GtkText: ['text', 'placeholder-text'],
    GtkImage: ['icon-name'],
    GtkButton: ['tooltip-text', 'sensitive'],
    GtkMenuButton: ['tooltip-text', 'sensitive'],
    GtkSwitch: ['active', 'sensitive'],
    GtkCheckButton: ['active', 'sensitive'],
    AdwBanner: ['title', 'revealed'],
};

function words(node) {
    return (WORDS[node.type] ?? [])
        .map((name) => {
            try {
                const args = GLib.Variant.new_tuple([
                    GLib.Variant.new_string(node.path),
                    GLib.Variant.new_string(name),
                ]);
                return call('GetProperty', args);
            } catch {
                return null; // a widget that went away between the two calls
            }
        })
        .map((value) => JSON.stringify(value))
        .join(' ');
}

function outline(node, depth) {
    if (node.visible === false) return;
    const { width, height } = node.geometry ?? {};
    const classes = [...(node.cssClasses ?? [])].sort().map((name) => `.${name}`);
    print(`${'  '.repeat(depth)}${node.type}${classes.join('')} ${width}x${height} ${words(node)}`.trimEnd());
    for (const child of node.children ?? []) outline(child, depth + 1);
}

outline(call('DumpTree', GLib.Variant.new_tuple([GLib.Variant.new_string('window'), GLib.Variant.new_int32(64)])), 0);

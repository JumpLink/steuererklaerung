/** Paths without a leading `/` start in the app's directory. Android starts every app in `/`, where it may write nothing. */
import GLib from "gi://GLib?version=2.0";

GLib.chdir(process.cwd());

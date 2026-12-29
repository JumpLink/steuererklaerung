/**
 * What the back button does on the first page: the app goes into the background, as Android does it with
 * every app since version 12. Closing the window there would end the connection to the other devices and the
 * sync, and Android shows this same window again when the person comes back.
 */
import { Gdk, Gtk } from "@gjsify/adwaita-nativescript";
import { Application } from "@nativescript/core";

/** Dialogs, sheets and pages take the button first; it comes here when nothing is left to go back to. */
export function leaveOnBack(window: Pick<Gtk.Window, "add_controller">): void {
  const keys = new Gtk.EventControllerKey();
  keys.connect("key-pressed", (_keys: unknown, key: number) => {
    const { android } = Application;
    const activity = android.foregroundActivity ?? android.startActivity;
    return key === Gdk.KEY_Back && Boolean(activity?.moveTaskToBack(true));
  });
  window.add_controller(keys);
}

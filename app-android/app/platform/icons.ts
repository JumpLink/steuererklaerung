/** The desktop's `frontends/desktop/icons.ts` on a phone: the icons come out of the app, not out of a theme folder. */
import Gtk from "@girs/gtk-4.0";
import { GioResource, resources_register } from "@gjsify/adwaita-core";

import icons from "../icons/icons.gresource.xml";

export const APP_ICON = "eu.jumplink.Steuererklaerung";

let registered = false;

export function registerAppIcons(widget: Gtk.Widget): void {
  const display = widget.get_display();
  if (registered || !display) return;
  registered = true;
  // Not the real GIO's register: the widgets draw their icons from the resources of their own library.
  resources_register(GioResource.new_from_data(icons));
  Gtk.IconTheme.get_for_display(display).add_resource_path("/eu/jumplink/Steuererklaerung/icons");
}

import type { EventData, Page } from "@nativescript/core";
import { BhMainWindow } from "../window.ts";

export function onLoaded(args: EventData): void {
  const page = args.object as Page;
  // "Loaded" comes again whenever the person returns from another app, such as the camera.
  if (page.content instanceof BhMainWindow) return;
  page.content = new BhMainWindow();
  console.log("STEUER window built");
}

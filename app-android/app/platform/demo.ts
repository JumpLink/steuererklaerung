/** The demo data comes with the app; the books it is used with are a copy, because an update replaces the original. */
import { cpSync, existsSync } from "node:fs";

import { knownFolders, path } from "@nativescript/core";

export function provideDemo(): void {
  const copy = path.join(knownFolders.documents().path, "demo");
  if (!existsSync(path.join(copy, "steuererklaerung.json"))) {
    cpSync(path.join(knownFolders.currentApp().path, "assets", "demo"), copy, { recursive: true });
  }
  process.env.STEUER_DEMO_DIR = copy;
}

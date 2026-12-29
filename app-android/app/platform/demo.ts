/** The demo data comes with the app; the books it is used with are a copy, because an update replaces the original. */
import { existsSync, mkdirSync } from "node:fs";

import { knownFolders, path } from "@nativescript/core";

import { copyWhole } from "../../../app/src/core/lib/whole-file.ts";

const MANIFEST = "steuererklaerung.json";

export function provideDemo(): void {
  const copy = path.join(knownFolders.documents().path, "demo");
  if (!existsSync(path.join(copy, MANIFEST))) {
    mkdirSync(copy, { recursive: true });
    copyWhole(path.join(knownFolders.currentApp().path, "assets", "demo"), copy, MANIFEST);
  }
  process.env.STEUER_DEMO_DIR = copy;
}

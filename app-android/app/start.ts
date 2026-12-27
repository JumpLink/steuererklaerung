/**
 * The desktop app on a phone: the same window over the same core. What `frontends/desktop/main.ts` does
 * before the window opens and Android has a use for happens here in the same order. The command line, the
 * MCP server and the helper processes are missing: Android has none of them.
 */
import "./i18n";
import "./platform/files";

import { Adw, registerAdwaita } from "@gjsify/adwaita-nativescript";

import { installMigrationBackup } from "../../app/src/core/actions/backup.ts";
import { ensureDemoSeeded } from "../../app/src/core/actions/demo-seed.ts";
import { setAssistantOfferedOverride } from "../../app/src/core/config/assistant-offered.ts";
import { applyDemoEnv } from "../../app/src/core/config/demo.ts";
import { limitAbilities } from "../../app/src/core/config/abilities.ts";
import { loadUserSettings } from "../../app/src/core/config/user-settings.ts";
import { setFinTSInteraction } from "../../app/src/core/clients/fints/interaction.ts";
import { applyPathEnv } from "../../app/src/core/paths.ts";
import { loadWorkspace } from "../../app/src/core/presenters/app-state.ts";
import { installJoinBackup } from "../../app/src/core/vault/manage.ts";
import { guardStore } from "../../app/src/core/vault/state.ts";
import { aboutThisApp, installAbout } from "../../app/src/frontends/desktop/about-dialog.ts";
import { APP_ID } from "../../app/src/frontends/desktop/constants.ts";
import { useAppState } from "../../app/src/frontends/desktop/data/app-state.ts";
import { dialogFinTSInteraction } from "../../app/src/frontends/desktop/fints-interaction.ts";
import { appStateQuery } from "../../app/src/frontends/desktop/read/queries.ts";
import { MainWindow } from "../../app/src/frontends/desktop/window.ts";
import { guard } from "../../app/src/frontends/desktop/worker/reply.ts";
import { runBackupInBackground } from "./platform/background-backup";
import { provideDemo } from "./platform/demo";

registerAdwaita();

setAssistantOfferedOverride(false);
// No device node yet, and Android shows no app the folders of another.
limitAbilities({ pairing: false, folders: false });

provideDemo();
if (loadUserSettings().preferredMode === "demo") process.env.STEUER_DEMO = "1";
applyDemoEnv();
// No encrypted backup before a migration: the desktop makes it in a process it waits for. Without one the
// core refuses the migration instead of writing the books in the clear.
installMigrationBackup();
applyPathEnv();
guardStore();
installJoinBackup(() => runBackupInBackground("before-join"));
setFinTSInteraction(dialogFinTSInteraction);

const app = new Adw.Application({ applicationId: APP_ID });
app.connect("startup", () => installAbout(app as never, aboutThisApp()));

/** The two things the window needs before it can show anything are read first, as on the desktop. */
async function openWindow(): Promise<MainWindow> {
  useAppState(await appStateQuery());
  const workspace = await guard(async () => loadWorkspace());
  return new MainWindow(app as never, workspace);
}

// Android may ask again while the window is still being made.
let making = false;
const opened = new Promise<MainWindow>((resolve, reject) => {
  app.connect("activate", () => {
    const open = app.get_active_window() as MainWindow | null;
    if (open) return open.present();
    if (making) return;
    making = true;
    openWindow()
      .then((made) => {
        made.present();
        resolve(made);
      })
      .catch(reject)
      .finally(() => (making = false));
  });
});

// Android waits for this module before it opens the app, so nothing here may take time: the demo is filled
// behind the open window.
void Promise.all([opened, ensureDemoSeeded()]).then(([open, filled]) => {
  if (filled) open.activate_action("win.workspace-changed", null);
});
void app.runAsync([]);

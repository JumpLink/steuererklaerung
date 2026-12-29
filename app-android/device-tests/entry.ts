/** The tests of the shared core, run in the app on a phone or an emulator. `run.mjs` starts it and reads the log. */
import "../app/platform";
// The devices of the tests keep their keys as the app does.
import "../app/platform/device-keys";
import "../../app/tests/helpers/isolate-env.ts";
import "../app/platform/device-name";
import { Application, Label } from "@nativescript/core";
import { run } from "@gjsify/unit";
import suites from "virtual:core-tests";

import deviceKeys from "./device-keys.test";
import http from "./http.test";
import { SKIPPED } from "./left-out";
import pdf from "./pdf.test";
import scan from "./scan.test";

// The limits are for a developer's computer. Several devices in one process take longer here.
const limits = { testTimeout: 20_000, suiteTimeout: 120_000, timeout: 600_000 };

Application.on("launch", () => setTimeout(() => void run({ ...suites, deviceKeys, http, pdf, scan }, { ...limits, skip: SKIPPED }), 500));
Application.run({
  create: () => {
    const label = new Label();
    label.text = "Tests";
    return label;
  },
});

import type { NativeScriptConfig } from "@nativescript/core";

/** Set by `device-tests/run.mjs`: the tests of the shared core, as an app of their own beside the real one. */
const tests = process.env.DEVICE_TESTS === "1";

export default {
  id: tests ? "eu.jumplink.Steuererklaerung.tests" : "eu.jumplink.Steuererklaerung",
  appPath: "app",
  appResourcesPath: "data",
  bundler: "vite",
  bundlerConfigPath: tests ? "vite.device-tests.config.ts" : "vite.config.ts",
  android: {
    v8Flags: "--expose_gc",
    gradleVersion: "8.14.3",
    markingMode: "none",
    codeCache: true,
  },
  cssParser: "rework",
} as NativeScriptConfig;

/**
 * Runs the tests of the shared core on an emulator or a phone, in an app of its own beside the real one:
 *
 *   npm run test:device                    all of them
 *   npm run test:device -- unit/vault      those whose path contains this
 *
 * Needs the Android SDK and one connected device; with several, `ANDROID_SERIAL` names it.
 */
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const APP = "eu.jumplink.Steuererklaerung.tests";
const APK = "platforms/android/app/build/outputs/apk/debug/app-debug.apk";
/** Silence this long means the app is gone or stuck. The longest test may take 20 seconds. */
const SILENCE_MS = 90_000;
const root = fileURLToPath(new URL("..", import.meta.url));
const only = process.argv[2] ?? "";

function must(command, args, options = {}) {
  const { status, error } = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (status !== 0) throw error ?? new Error(`${command} ${args.join(" ")} ended with ${status}`);
}

/** The files the tests read: in the app's own directory, where they find them as in `app/` of the repository. */
function copyFixtures() {
  const passing = "/data/local/tmp/steuererklaerung-tests";
  must("adb", ["shell", `rm -rf ${passing} && mkdir -p ${passing}/tests`]);
  must("adb", ["push", "-q", "../app/tests/fixtures", `${passing}/tests/fixtures`]);
  must("adb", ["push", "-q", "../app/demo", `${passing}/demo`]);
  must("adb", ["shell", `chmod -R a+rX ${passing} && run-as ${APP} sh -c 'mkdir -p files && cp -r ${passing}/. files/'`]);
  must("adb", ["shell", `rm -rf ${passing}`]);
}

function start() {
  must("adb", ["logcat", "-c"]);
  must("adb", ["shell", "am", "start", "-W", "-n", `${APP}/com.tns.NativeScriptActivity`], { stdio: "ignore" });
}

/** Print what the app logs until the tests name their result. */
function follow() {
  return new Promise((resolve) => {
    const log = spawn("adb", ["logcat", "-v", "raw", "-s", "JS:*", "System.err:*", "AndroidRuntime:E"]);
    let timer;
    const end = (passed, why) => {
      clearTimeout(timer);
      log.kill();
      if (why) console.error(why);
      resolve(passed);
    };
    const wait = () => {
      clearTimeout(timer);
      timer = setTimeout(() => end(false, "The app says nothing any more."), SILENCE_MS);
    };
    let rest = "";
    let verdict = null;
    log.stdout.setEncoding("utf8").on("data", (text) => {
      wait();
      const lines = (rest + text).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        const said = line.replace(/^CONSOLE [A-Z]+: ?/, "");
        console.log(said);
        // The lines after it say why.
        if (/FATAL EXCEPTION/.test(said)) setTimeout(() => end(false, "The app crashed."), 2000);
        if (verdict === null && /\d+ tests passed/.test(said)) verdict = true;
        if (/\d+ of \d+ tests failed|a suite body threw|failures? outside any test/.test(said)) verdict = false;
      }
      // The list of failed tests follows the verdict.
      if (verdict !== null) setTimeout(() => end(verdict), 1000);
    });
    wait();
  });
}

must("npx", ["ns", "build", "android"], { env: { ...process.env, DEVICE_TESTS: "1", ONLY: only } });
// Anew each time: no books of the last run, and no mark that it crashed.
spawnSync("adb", ["uninstall", APP]);
must("adb", ["install", APK]);
copyFixtures();
start();
process.exit((await follow()) ? 0 : 1);

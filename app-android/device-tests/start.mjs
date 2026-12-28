/**
 * Starts the real app on an emulator and goes from the welcome to the demo, as a person does the first time:
 *
 *   npm run test:start
 *
 * The tests of the core say nothing about the window. Twice an update of gjsify left the app with an empty
 * page or without its folder while every one of them passed.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const APP = "eu.jumplink.Steuererklaerung";
const APK = "platforms/android/app/build/outputs/apk/debug/app-debug.apk";
/** An emulator without a graphics card needs a while for its first page. */
const PATIENCE_MS = 90_000;
/** What a person presses, and at the end what the demo shows. */
const PRESS = ["Next", "Understood", "Try the demo"];
const SHOWN = "Fischer & Weber GbR";
const root = fileURLToPath(new URL("..", import.meta.url));

function run(command, args, options = {}) {
  const { status, stdout, error } = spawnSync(command, args, { cwd: root, encoding: "utf8", ...options });
  if (status !== 0) throw error ?? new Error(`${command} ${args.join(" ")} ended with ${status}`);
  return stdout;
}
const adb = (...args) => run("adb", args, { stdio: ["ignore", "pipe", "ignore"] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every text on the screen with its middle; nothing while the screen still moves. */
function texts() {
  try {
    adb("shell", "rm -f /sdcard/window.xml; uiautomator dump /sdcard/window.xml");
    const nodes = adb("shell", "cat", "/sdcard/window.xml").matchAll(
      /text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g,
    );
    return [...nodes].map(([, text, left, top, right, bottom]) => ({
      text: text.replaceAll("&amp;", "&"),
      x: Math.round((Number(left) + Number(right)) / 2),
      y: Math.round((Number(top) + Number(bottom)) / 2),
    }));
  } catch {
    return [];
  }
}

const said = () => adb("logcat", "-d", "-v", "raw", "-s", "JS:*", "System.err:*", "AndroidRuntime:E");

async function find(wanted) {
  let seen = [];
  for (const end = Date.now() + PATIENCE_MS; Date.now() < end; await sleep(500)) {
    if (/FATAL EXCEPTION|Unhandled promise rejection/.test(said())) break;
    const now = texts();
    if (now.length) seen = now;
    const found = now.findLast(({ text }) => text === wanted);
    if (found) return found;
  }
  console.error(said());
  throw new Error(`“${wanted}” did not appear. On the screen: ${seen.map(({ text }) => text).join(" | ") || "nothing"}`);
}

// It begins without any books, and on a phone they may be somebody's own.
if (adb("shell", "getprop", "ro.kernel.qemu").trim() !== "1" && adb("shell", "getprop", "ro.boot.qemu").trim() !== "1") {
  throw new Error("Only on an emulator: this removes the app with everything in it.");
}
run("npx", ["ns", "build", "android"], { stdio: "inherit" });
spawnSync("adb", ["uninstall", APP]);
adb("install", APK);
adb("logcat", "-c");
adb("shell", "am", "start", "-W", "-n", `${APP}/com.tns.NativeScriptActivity`);
for (const label of PRESS) {
  const { x, y } = await find(label);
  adb("shell", "input", "tap", String(x), String(y));
  // The page slides in, and a tap on the way hits what was there before.
  await sleep(1000);
}
await find(SHOWN);
console.log("The app starts and shows the demo.");

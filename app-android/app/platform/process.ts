/**
 * The `process` the shared code expects, with the app's own directories in its environment. Imported
 * before everything else: gjsify's modules take over the environment they find here, so there is one.
 */
import { knownFolders, path } from "@nativescript/core";

const files = knownFolders.documents().path;
const temporary = knownFolders.temp().path;

const environment: Record<string, string | undefined> = {
  HOME: files,
  TMPDIR: temporary,
  XDG_DATA_HOME: path.join(files, "data"),
  XDG_CONFIG_HOME: path.join(files, "config"),
  XDG_CACHE_HOME: path.join(temporary, "cache"),
  XDG_STATE_HOME: path.join(files, "state"),
};

const output = {
  write(text: string): boolean {
    console.log(text.replace(/\n$/, ""));
    return true;
  },
};

/** Android names the processor in its own way. */
const processors: Record<string, string> = { "arm64-v8a": "arm64", x86_64: "x64", "armeabi-v7a": "arm", x86: "ia32" };

const known = (globalThis as { process?: Partial<NodeJS.Process> }).process ?? {};
const shell: Record<string, unknown> = {
  // First: gjsify's own small `process` says that the app works in `/`, where it may write nothing.
  ...known,
  argv: ["steuer"],
  platform: "android",
  arch: processors[android.os.Build.SUPPORTED_ABIS[0]] ?? "arm64",
  pid: android.os.Process.myPid(),
  versions: {},
  stdout: output,
  stderr: output,
  cwd: () => files,
  on: () => shell,
  off: () => shell,
  umask: () => 0,
  nextTick: (work: (...args: unknown[]) => void, ...args: unknown[]) => queueMicrotask(() => work(...args)),
  hrtime: Object.assign(() => [0, 0], { bigint: () => BigInt(Date.now()) * 1_000_000n }),
  env: Object.assign(known.env ?? {}, environment),
};
Object.defineProperty(globalThis, "process", { value: shell, configurable: true, writable: true });

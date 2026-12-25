import { knownFolders, path } from "@nativescript/core";
const root = knownFolders.documents().path;
const tmp = path.join(root, "tmp");
knownFolders.documents().getFolder("tmp");
const g = globalThis as any;
g.process ??= {};
const p = g.process;
p.env ??= {}; p.argv ??= ["steuer"]; p.platform ??= "android"; p.pid ??= android.os.Process.myPid(); p.cwd ??= () => root; p.on ??= () => p; p.off ??= () => p; p.nextTick ??= (f: any, ...a: any[]) => queueMicrotask(() => f(...a)); p.versions ??= {}; p.stdout ??= { write: (s: string) => console.log(s) }; p.stderr ??= p.stdout; p.hrtime ??= Object.assign(() => [0, 0], { bigint: () => BigInt(Date.now()) * 1000000n }); p.umask ??= () => 0;
Object.assign(p.env, { HOME: root, TMPDIR: tmp, XDG_DATA_HOME: path.join(root, "data"), XDG_CONFIG_HOME: path.join(root, "config"), STEUER_DEMO_DIR: path.join(knownFolders.currentApp().path, "assets", "demo") });

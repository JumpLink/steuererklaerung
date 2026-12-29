// A secret on standard input has to reach the action, and the command has to say how it went.
//
// Reading standard input to its end once stopped the main loop of the built program: `steuer pair_device
// --stdin pairingSecret` ended with success, without a word and without pairing. The tests of the command
// line hand the text over themselves and could not see it.
//
// Prerequisite: `gjsify run build:gjs`. Run with: `node tests/integration/stdin-gjs-smoke.mjs`; a bundle of
// the desktop app may be named as the argument, it has the same commands.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bundle = resolve(process.argv[2] ?? join(app, 'dist', 'steuer.gjs.mjs'));
const gjsify = join(app, '..', 'node_modules', '.bin', 'gjsify');
if (!existsSync(bundle)) throw new Error(`build the bundle first: ${bundle} is missing`);

/** Its own data and settings, and no session bus: it must not find the keyring of the person who runs this. */
function instance(name) {
    const home = mkdtempSync(join(tmpdir(), `steuer-stdin-${name}-`));
    const env = { ...process.env, HOME: home, XDG_DATA_HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home };
    Object.assign(env, { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent', GIO_USE_VFS: 'local', LANGUAGE: 'en' });
    Object.assign(env, { STEUER_DEVICE_NAME: name });
    return { home, env };
}

/** Starts a command; `said()` is everything it wrote so far. */
function steuer(env, args) {
    // A group of its own, so that the end of the test reaches gjs and not only the launcher.
    const child = spawn(gjsify, ['run', bundle, ...args], { env, detached: true });
    let text = '';
    child.stdout.on('data', (chunk) => (text += chunk));
    child.stderr.on('data', (chunk) => (text += chunk));
    const ended = new Promise((done) => child.on('close', done));
    return { child, ended, said: () => text };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const main = instance('main');
const other = instance('other');
const port = String(38000 + (process.pid % 1000));
const server = steuer(main.env, ['serve', '--pair', '--host', '127.0.0.1', '--port', port]);
let client;
try {
    let code;
    for (let look = 0; look < 120 && !code; look++) {
        await sleep(250);
        code = /gjsify-peer:\S+/.exec(server.said())?.[0];
    }
    if (!code) throw new Error(`steuer serve --pair shows no code:\n${server.said().slice(-1500)}`);
    client = steuer(other.env, ['pair_device', '--stdin', 'pairingSecret']);
    client.child.stdin.end(`${code}\n`);
    const late = setTimeout(() => process.kill(-client.child.pid, 'SIGKILL'), 60_000);
    const status = await client.ended;
    clearTimeout(late);
    // The launcher repeats the whole command line first.
    const said = client.said().split('\n').slice(1).join('\n').trim();
    if (status !== 0 || !/"name": "main"/.test(said)) {
        console.error(`steuer pair_device ended with ${status}, and it said: ${said.slice(-1500) || 'nothing'}`);
        process.exitCode = 1;
    } else {
        console.log('steuer pair_device --stdin paired the two instances');
    }
} finally {
    for (const run of [server, client]) {
        if (run?.child.exitCode === null) process.kill(-run.child.pid, 'SIGKILL');
    }
    for (const { home } of [main, other])
        rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

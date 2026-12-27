// A command that keeps running has to sleep while nobody asks it anything.
//
// GJS asks for work in a circle as long as a top-level await is pending: `steuer web`, `serve` and `mcp`
// once kept a whole processor core busy that way, and every other test stayed green.
//
// Prerequisite: `gjsify run build:gjs`. Run with: `node tests/integration/idle-gjs-smoke.mjs`; a bundle of
// the desktop app may be named as the argument, it has the same commands.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bundle = resolve(process.argv[2] ?? join(app, 'dist', 'steuer.gjs.mjs'));
const gjsify = join(app, '..', 'node_modules', '.bin', 'gjsify');
if (!existsSync(bundle)) throw new Error(`build the bundle first: ${bundle} is missing`);

/** Clock ticks (1/100 s) the processes of the group used so far. */
function ticks(group) {
    let sum = 0;
    for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
        try {
            const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
            if (Number(fields[2]) === group) sum += Number(fields[11]) + Number(fields[12]);
        } catch {
            // It ended while we were reading.
        }
    }
    return sum;
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Share of a processor core the command uses once it has settled, in percent. */
async function idleLoad(args, answers = async () => true) {
    const home = mkdtempSync(join(tmpdir(), 'steuer-idle-'));
    const env = { ...process.env, HOME: home, XDG_DATA_HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home };
    Object.assign(env, { STEUER_DEMO_DIR: join(home, 'demo') });
    const child = spawn(gjsify, ['run', bundle, ...args], {
        env,
        detached: true,
        stdio: ['pipe', 'ignore', 'inherit'],
    });
    let ended = null;
    child.on('exit', (code) => (ended = code));
    try {
        // Settled: two quiet looks in a row, or the time is up and the last look counts.
        let load = 100;
        for (let look = 0, quiet = 0; look < 15 && quiet < 2; look++) {
            const before = ticks(child.pid);
            await sleep(2000);
            if (ended !== null) throw new Error(`steuer ${args.join(' ')} ended with ${ended}`);
            load = (ticks(child.pid) - before) / 2;
            quiet = look > 0 && load < 20 ? quiet + 1 : 0;
        }
        // Quiet, but because it is waiting and not because it never started.
        if (!(await answers())) throw new Error(`steuer ${args.join(' ')} does not answer`);
        return load;
    } finally {
        if (ended === null) process.kill(-child.pid, 'SIGKILL');
        rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
}

// Two runs side by side, for the two bundles, need a port each.
const port = String(39000 + (process.pid % 1000));
const commands = [
    ['web', '--demo', '--port', port],
    ['mcp', '--demo'],
];
const loads = await Promise.all([
    idleLoad(commands[0], async () => (await fetch(`http://127.0.0.1:${port}/`, { redirect: 'manual' })).status < 500),
    idleLoad(commands[1]),
]);
commands.forEach((args, i) => console.log(`steuer ${args.join(' ')}: ${loads[i]} % of a core while idle`));
if (loads.some((load) => load >= 20)) {
    console.error('A command that waits must not be busy: see runCli() in src/frontends/cli/main.ts.');
    process.exit(1);
}

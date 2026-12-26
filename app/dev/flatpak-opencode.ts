/**
 * Writes the opencode module into the Flatpak manifest, and the form for a Flatpak in one file beside it:
 * `gjsify run flatpak:opencode`, once after a new `@lotsman/core`. Both follow from lotsman's catalog (address,
 * checksum and size per architecture); `tests/unit/assistant/flatpak-opencode.test.ts` fails until it was run.
 *
 *   - `eu.jumplink.Steuererklaerung.json` and its source in `package.json` get the `extra-data` module: the
 *     person's computer fetches opencode while it installs the app.
 *   - `build-aux/opencode-built-in.json` is what `release.yml` puts into the one-file bundle, which cannot fetch
 *     anything. The agent is part of the build there.
 *
 * It is always the LAST module. The built-in one has to be: a module built after it may strip the agent, which
 * then does not start.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { BUNDLED_AGENTS, builtInAgentModule, flatpakAgentModule } from '@lotsman/core';

interface Module {
    readonly name: string;
}

const agent = BUNDLED_AGENTS.find(({ id }) => id === 'opencode');
if (!agent) throw new Error('lotsman has no opencode in its catalog');
const last = (modules: readonly Module[]): Module[] => [
    ...modules.filter(({ name }) => name !== agent.id),
    flatpakAgentModule(agent),
];

const root = join(process.cwd(), '..');
function change(file: string, indent: number, edit: (json: never) => void): void {
    const path = join(root, file);
    const json = JSON.parse(readFileSync(path, 'utf-8')) as never;
    edit(json);
    writeFileSync(path, `${JSON.stringify(json, null, indent)}\n`);
}

change('eu.jumplink.Steuererklaerung.json', 2, (json: { modules: Module[] }) => {
    json.modules = last(json.modules);
});
change('package.json', 1, (json: { gjsify: { flatpak: { modules: Module[] } } }) => {
    json.gjsify.flatpak.modules = last(json.gjsify.flatpak.modules);
});
writeFileSync(
    join(root, 'build-aux/opencode-built-in.json'),
    `${JSON.stringify(builtInAgentModule(agent), null, 2)}\n`,
);
console.log(`opencode ${agent.version}: written`);

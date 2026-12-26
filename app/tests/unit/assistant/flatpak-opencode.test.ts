/**
 * The Flatpak's opencode is the one lotsman's catalog names. An older one is below what the assistant's limits
 * were measured on (2.0.22 was), and then it is not offered at all: a Flatpak without an assistant.
 */
import { describe, expect, it } from '@gjsify/unit';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BUNDLED_AGENTS, builtInAgentModule, flatpakAgentModule, limitProblem } from '@lotsman/core';

const read = (file: string): never => JSON.parse(readFileSync(join(process.cwd(), '..', file), 'utf-8')) as never;

export default async () => {
    await describe('opencode in the Flatpak (gjsify run flatpak:opencode writes it)', async () => {
        const agent = BUNDLED_AGENTS.find(({ id }) => id === 'opencode');
        if (!agent) throw new Error('lotsman has no opencode in its catalog');

        await it('is the last module of the manifest and of its source, as the catalog has it', async () => {
            const { modules } = read('eu.jumplink.Steuererklaerung.json') as { modules: unknown[] };
            const { gjsify } = read('package.json') as { gjsify: { flatpak: { modules: unknown[] } } };
            for (const list of [modules, gjsify.flatpak.modules])
                expect(JSON.stringify(list.at(-1))).toBe(JSON.stringify(flatpakAgentModule(agent)));
        });

        await it('is the same one in the Flatpak that is a single file', async () => {
            expect(JSON.stringify(read('build-aux/opencode-built-in.json'))).toBe(
                JSON.stringify(builtInAgentModule(agent)),
            );
        });

        await it('is new enough to be held to this app’s tools', async () => {
            expect(limitProblem({ id: agent.id, version: agent.version })).toBe(null);
        });
    });
};

/**
 * The mechanism that lets an AGENT call an action whose input carries a secret.
 *
 * The rule without it: an action whose input names a secret (`pin`, `password`, …) is never
 * offered to an agent, because the value would travel through the model provider on its way to
 * the tool. The mechanism is `agentOmitsSecrets`: the tool EXISTS, and its schema DROPS the
 * secret — so the agent cannot pass one, and the action takes the secret from a store the person
 * filled.
 *
 * These tests show that the mechanism is honest:
 *
 *   - the tool's schema really has no `pin` and no `keystorePath` — the secret is gone, not hidden;
 *   - a call that names the secret anyway is REFUSED, not silently ignored;
 *   - a call with a stored PIN runs — the PIN comes from the store, never from the caller;
 *   - without a stored PIN the action refuses with the way to store one, and it never prompts;
 *   - the action's own catalog schema is untouched — the CLI still passes the PIN.
 *
 * A temp manifest and a temp ledger throughout; the ERiC is faked, so no native library loads and
 * nothing reaches the network.
 */
import { afterEach, beforeEach, describe, expect, it } from '@gjsify/unit';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { DEFAULT_SYNC_CONFIG } from '../../../src/core/config/schema/paperless.ts';
import type { AppContext } from '../../../src/core/context.ts';
import { CATALOG } from '../../../src/core/commands/catalog/index.ts';
import { clearActions } from '../../../src/core/commands/registry.ts';
import { resetDeviceIdCache } from '../../../src/core/commands/device.ts';
import { clearCatalogToolTiers } from '../../../src/core/actions/assistant/write-tiers.ts';
import {
    agentDroppedFieldsOf,
    agentOmittedFieldsOf,
    agentOmitsSecretsOf,
    secretFieldsOf,
} from '../../../src/core/commands/catalog/risks.ts';
import { NO_PIN_STORED, ericDeps } from '../../../src/core/commands/catalog/gap-actions-4.ts';
import { toActionInput } from '../../../src/frontends/mcp/catalog-registry.ts';
import { createMcpServerWithTools } from '../../../src/frontends/mcp/server.ts';
import { mayBeGenerated } from '../../../src/frontends/mcp/catalog-tools.ts';
import { demoDir } from '../../../src/core/config/demo.ts';
import { writeManifestFixture, type FixtureEntity } from '../../helpers/manifest-fixture.ts';

/** The action that uses the mechanism: the tax-office query with the ELSTER PIN. */
const ACTION = 'query_tax_account';

export default async () => {
    await describe('the mechanism that lets an agent call an action with a secret', async () => {
        let dir = '';
        let manifestDir = '';
        let previousWorkspace: string | undefined;
        let previousPin: string | undefined;
        let previousDeps: typeof ericDeps;

        /**
         * The demo manifest — it has an entity WITH an ELSTER config, so the query can resolve
         * it. The test drives a copy, never the person's own.
         */
        function useDemoManifest(): { entity: string; manifest: Record<string, unknown> } {
            const demo = JSON.parse(readFileSync(join(demoDir(), 'steuererklaerung.json'), 'utf8')) as {
                entities: (FixtureEntity & { elster?: Record<string, unknown> })[];
                [k: string]: unknown;
            };
            const entities = demo.entities.map((e) => ({
                ...e,
                accounts: e.accounts ?? [],
                // The query needs a certificate to sign with — the demo names none. Only the
                // entities that HAVE an ELSTER section get one: an empty section is not a
                // valid one, and the manifest is validated as a whole.
                elster:
                    e.elster && Object.keys(e.elster).length > 0
                        ? { ...e.elster, keystore_path: '/tmp/does-not-exist.p12' }
                        : e.elster,
            }));
            const made = writeManifestFixture({ ...demo, entities });
            manifestDir = made.dir;
            process.env.STEUER_WORKSPACE = made.path;
            return {
                entity: demo.entities[0].id,
                manifest: { ...demo, entities },
            };
        }

        /** The ERiC, faked: it validates and it "sends" — nothing leaves the machine. */
        function fakeEric(sent: unknown[]) {
            return async () => ({
                validateXml: () => ({ returnCode: 0 }),
                sendXml: (...args: unknown[]) => {
                    sent.push(args);
                    return { ok: true, returnCode: 0, serverantwortXml: '<KeinDaten/>' };
                },
            });
        }

        beforeEach(() => {
            dir = mkdtempSync(join(tmpdir(), 'agent-omits-secrets-'));
            resetDeviceIdCache();
            clearActions();
            clearCatalogToolTiers();
            previousWorkspace = process.env.STEUER_WORKSPACE;
            previousPin = process.env.ELSTER_PIN;
            previousDeps = { ...ericDeps };
        });

        afterEach(() => {
            if (previousWorkspace === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previousWorkspace;
            if (previousPin === undefined) delete process.env.ELSTER_PIN;
            else process.env.ELSTER_PIN = previousPin;
            Object.assign(ericDeps, previousDeps);
            rmSync(dir, { recursive: true, force: true });
            if (manifestDir) rmSync(manifestDir, { recursive: true, force: true });
            manifestDir = '';
            clearActions();
            clearCatalogToolTiers();
        });

        // ── The flag and what it means ─────────────────────────────────────────────────────────

        await it('marks the action as omitting the secret for an agent', async () => {
            expect(agentOmitsSecretsOf(ACTION)).toBe(true);
            // The secret is still in the action's own schema — the CLI needs it.
            expect(secretFieldsOf(ACTION)).toStrictEqual(['pin']);
            expect(Object.keys(CATALOG[ACTION].input.shape)).toContain('pin');
        });

        await it('names the extra fields the agent may not touch', async () => {
            // The certificate file is not a secret by name, but an agent that named one would
            // point the query at a certificate it picked. The list is explicit.
            expect(agentOmittedFieldsOf(ACTION)).toStrictEqual(['keystorePath']);
            expect(agentDroppedFieldsOf(ACTION)).toStrictEqual(['keystorePath', 'pin']);
        });

        await it('offers the action to an agent, because its tool carries no secret', async () => {
            expect(mayBeGenerated(ACTION)).toBe(true);
        });

        await it('keeps the rule for every other action that carries a secret', async () => {
            // The mechanism is the action's own — no other action gets it for free.
            const others = ['submit_filing', 'save_mailbox_password', 'manage_elster_pin'];
            for (const name of others) {
                expect(agentOmitsSecretsOf(name)).toBe(false);
                expect(mayBeGenerated(name)).toBe(false);
            }
        });

        // ── The tool's schema ──────────────────────────────────────────────────────────────────

        await it('drops the secret and the certificate file from the tool', async () => {
            const { client, close } = await connectWithTools();
            try {
                const listed = await client.listTools();
                const tool = listed.tools.find((t) => t.name === ACTION);
                expect(tool === undefined).toBe(false);
                if (!tool) throw new Error('the tool is not registered');
                const fields = Object.keys((tool.inputSchema as { properties?: object })?.properties ?? {});
                expect(fields).not.toContain('pin');
                expect(fields).not.toContain('keystorePath');
                // The rest stays — the tool is the action minus its secrets.
                expect(fields).toContain('entityId');
                expect(fields).toContain('steuerart');
                expect(fields).toContain('jahr');
                expect(fields).toContain('check');
            } finally {
                await close();
            }
        });

        await it('refuses a call that names the secret anyway', async () => {
            // The schema drops the field, so the MCP client rejects it before the handler runs.
            // Either way the secret does NOT reach the action — a refusal is the only outcome
            // that may happen, and a silent drop would let the caller think it was used.
            const { client, close } = await connectWithTools();
            try {
                const result = await client.callTool({
                    name: ACTION,
                    arguments: { entityId: 'x', pin: '123456' },
                });
                expect(result.isError).toBe(true);
                const text = JSON.stringify(result.content);
                expect(text).not.toContain('123456');
            } finally {
                await close();
            }
        });

        await it('lets an agent back up, but never choose the folder or what is pruned', async () => {
            expect(agentDroppedFieldsOf('create_backup')).toStrictEqual(['keep', 'root']);
            expect(() => toActionInput('create_backup', { keep: 1 })).toThrow(/keep/);
        });

        await it('lets an agent fetch the official rates but never bring its own', async () => {
            const { client, close } = await connectWithTools();
            try {
                const tool = (await client.listTools()).tools.find((t) => t.name === 'import_bmf_rates');
                const schema = tool?.inputSchema as { properties: object };
                expect(Object.keys(schema.properties).sort()).toStrictEqual(['dryRun', 'year']);
                expect(() => toActionInput('import_bmf_rates', { csvBase64: 'AAAA' })).toThrow(/csv/);
            } finally {
                await close();
            }
        });

        // ── The action refuses without a stored PIN ───────────────────────────────────────────

        await it('refuses without a stored PIN, and names the way to store one', async () => {
            // No PIN in the environment and none in the keyring: the action must refuse and must
            // never ask. The message names `manage_elster_pin`.
            const { entity } = useDemoManifest();
            delete process.env.ELSTER_PIN;
            const sent: unknown[] = [];
            ericDeps.account = fakeEric(sent);
            const { queryTaxAccount } = await import('../../../src/core/commands/catalog/gap-actions-4.ts');
            let failed = '';
            try {
                await queryTaxAccount({ entityId: entity });
            } catch (err) {
                failed = (err as Error).message;
            }
            expect(failed).toBe(NO_PIN_STORED);
            expect(failed).toContain('manage_elster_pin');
            // Nothing was sent — the query never left the machine.
            expect(sent.length).toBe(0);
        });

        await it('sends the query when a PIN is stored', async () => {
            // The PIN comes from the store (here: the environment the person filled), never from
            // the caller. The query goes out and the answer says what came back.
            const { entity } = useDemoManifest();
            process.env.ELSTER_PIN = '123456';
            const sent: unknown[] = [];
            ericDeps.account = fakeEric(sent);
            const { queryTaxAccount } = await import('../../../src/core/commands/catalog/gap-actions-4.ts');
            const answer = (await queryTaxAccount({ entityId: entity })) as { sent: boolean };
            expect(answer.sent).toBe(true);
            expect(sent.length).toBe(1);
            // The PIN travelled to the ERiC — out of the store, not out of the caller.
            const options = (sent[0] as unknown[])[2] as { pin: string; keystorePath: string };
            expect(options.pin).toBe('123456');
            expect(options.keystorePath).toBe('/tmp/does-not-exist.p12');
        });

        await it('runs the TOOL with a stored PIN, and the tool never sees the secret', async () => {
            // The whole way through the MCP server: the tool's schema has no `pin`, the PIN comes
            // from the store, and the query goes out. This is the case the mechanism exists for.
            const { entity, manifest } = useDemoManifest();
            process.env.ELSTER_PIN = '123456';
            const sent: unknown[] = [];
            ericDeps.account = fakeEric(sent);
            const { client, close } = await connectWithTools(manifest);
            try {
                const result = await client.callTool({
                    name: ACTION,
                    arguments: { entityId: entity, steuerart: 'USt', jahr: 2025 },
                });
                // The tool ran and the query went out — with the PIN from the store.
                expect(result.isError).toBeFalsy();
                expect(sent.length).toBe(1);
                const options = (sent[0] as unknown[])[2] as { pin: string };
                expect(options.pin).toBe('123456');
                // The secret is nowhere in the tool's answer.
                expect(JSON.stringify(result.content)).not.toContain('123456');
            } finally {
                await close();
            }
        });

        await it('also asks the tax office where the assistant may only read', async () => {
            const { entity, manifest } = useDemoManifest();
            process.env.ELSTER_PIN = '123456';
            const sent: unknown[] = [];
            ericDeps.account = fakeEric(sent);
            const { client, close } = await connectWithTools(manifest, false);
            try {
                const { tools } = await client.listTools();
                const tool = tools.find((t) => t.name === ACTION);
                expect(tool?.annotations?.readOnlyHint).toBe(true);
                expect(tool?.annotations?.openWorldHint).toBe(true);
                // The writes stay away at this level.
                expect(tools.some((t) => t.name === 'add_time_entry')).toBe(false);
                const result = await client.callTool({ name: ACTION, arguments: { entityId: entity } });
                expect(result.isError).toBeFalsy();
                expect(sent.length).toBe(1);
            } finally {
                await close();
            }
        });

        await it('refuses the TOOL without a stored PIN, and never prompts', async () => {
            // The tool has no terminal to ask on: it refuses with the way to store a PIN.
            const { entity, manifest } = useDemoManifest();
            delete process.env.ELSTER_PIN;
            const sent: unknown[] = [];
            ericDeps.account = fakeEric(sent);
            const { client, close } = await connectWithTools(manifest);
            try {
                const result = await client.callTool({
                    name: ACTION,
                    arguments: { entityId: entity, steuerart: 'USt', jahr: 2025 },
                });
                expect(result.isError).toBe(true);
                expect(JSON.stringify(result.content)).toContain('manage_elster_pin');
                expect(sent.length).toBe(0);
            } finally {
                await close();
            }
        });
    });
};

/**
 * A client connected to a REAL MCP server with every group on, and the temp workspace it runs
 * against. The server reads its groups from the manifest, so the manifest carries the switch.
 */
async function connectWithTools(
    manifest?: Record<string, unknown>,
    allowWrite = true,
): Promise<{
    client: Client;
    close: () => Promise<void>;
}> {
    const { dir, path } = writeManifestFixture({
        ...manifest,
        entities: (manifest?.entities as { id: string; name: string; kind: string; accounts: string[] }[]) ?? [
            { id: 'x', name: 'X', kind: 'gbr', accounts: ['camt:*'] },
        ],
        // The demo manifest turns the writes off; most tests here need the write tools.
        app: { assistant: { enabled: true }, mcp: { enabled: true, allowWrite, groups: {} } },
    } as Parameters<typeof writeManifestFixture>[0]);
    const previous = process.env.STEUER_WORKSPACE;
    process.env.STEUER_WORKSPACE = path;
    const server = createMcpServerWithTools({ config: DEFAULT_SYNC_CONFIG } as unknown as AppContext);
    const client = new Client({ name: 'test', version: '0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    return {
        client,
        close: async () => {
            await client.close();
            if (previous === undefined) delete process.env.STEUER_WORKSPACE;
            else process.env.STEUER_WORKSPACE = previous;
            rmSync(dir, { recursive: true, force: true });
        },
    };
}

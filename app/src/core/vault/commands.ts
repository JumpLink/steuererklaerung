/**
 * Changes on their way between two devices (ADR 0006, step 3b): the part of the node that empties
 * the outbox of a copy, passes changes on as a server and runs them as the main device.
 *
 * A change keeps its command id on the whole way, and the main device answers a known id from its
 * journal. So everything here may be repeated: after a lost connection the same change is sent again.
 *
 * Without a connection an offline change goes into the shared folder. No answer comes back that way: the next
 * state shows the change in its journal. Only a refusal is written into the folder.
 */

import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { RpcError, type BlobDecision, type Channel, type DeviceIdentity } from '@gjsify/peer';
import {
    appendCommand,
    getCommandById,
    listCommands,
    openLedger,
    type CommandJournalEntry,
} from '@steuererklaerung/store';
import { z } from 'zod';

import type { CommandEnvelope } from '../commands/envelope.ts';
import { executeCommand, runWithoutJournal } from '../commands/execute.ts';
import type { ActionDefinition } from '../commands/registry.ts';
import { writePrivate } from '../lib/private-file.ts';
import type { FolderReader, FolderWriter, LeftChange } from './folder.ts';
import {
    onlyAsks,
    OPEN,
    Outbox,
    OUTBOX_KINDS,
    SERVER_ALONE,
    packChange,
    unpackChange,
    withVaultLock,
    type OutboxEntry,
} from './outbox.ts';
import { carriesSecret, missingSecret, pathField, SealingKeys } from './sealed.ts';
import { buildsOn, mayBeSealed, needsPersonThere, prepareOffline, touchedIds, withdraw } from './send.ts';
import { mayChangeBooks, readVaultState, vaultStatePath, writeVaultState } from './state.ts';

export const METHOD_COMMAND = 'vault.command';
const BLOB_PREFIX = 'command/';
/** A change may carry a receipt; larger files belong into the document server. */
const MAX_COMMAND_BYTES = 64 * 1024 * 1024;
/** An answer travels in one message, and a message holds 1 MiB. */
const MAX_ANSWER_CHARS = 512 * 1024;
/** How long the other side may take: the action may fetch from a bank. */
const ANSWER_MS = 10 * 60_000;
const PUMP_MS = 250;
/** Send again this long after a lost connection, or after a server said it keeps the change. */
const RETRY_MS = 5_000;
const ASK_AGAIN_MS = 60_000;
/** How long an answer waits for a process that asked and is gone. */
const SETTLED_KEPT_MS = 60 * 60_000;
/** How long a change in the folder waits for an earlier one it builds on, which a sync program may bring later. */
const EARLIER_ONE_MS = 24 * 60 * 60_000;

const MessageSchema = z.object({
    vaultId: z.string().min(1),
    /** The client a server passes this on for. */
    from: z.string().max(64).nullable(),
    kind: z.enum(OUTBOX_KINDS),
    sealed: z.object({ keyId: z.uuid(), text: z.string() }).optional(),
    dependsOn: z.array(z.uuid()),
    envelope: z.object({
        id: z.uuid(),
        action: z.string().min(1),
        schema: z.number().int(),
        epoch: z.number().int(),
        input: z.record(z.string(), z.unknown()),
        origin: z.enum(['mcp', 'assistant', 'cli', 'desktop', 'web']),
        createdAt: z.string().optional(),
        preconditions: z
            .array(z.object({ table: z.string(), key: z.string(), hash: z.string().nullable() }))
            .optional(),
    }),
});
type Message = z.infer<typeof MessageSchema>;

const ReplySchema = z.object({
    /** `refused`: it never ran, and no journal says so. `kept`: a server holds it for the main device. */
    status: z.enum(['accepted', 'conflict', 'rejected', 'refused', 'kept']),
    answer: z.unknown(),
});
type Reply = z.infer<typeof ReplySchema>;

export interface CommandExchangeOptions {
    /** The directory of the device state. */
    dir: string;
    ledgerPath: () => string;
    /** The device that takes changes: the main device, else a server. Null while none is connected. */
    target: () => Channel | null;
    /** The actions another device may ask for. */
    action: (name: string) => ActionDefinition | undefined;
    /** Whether the person revoked this device. The node only checks who is connected. */
    revoked: (deviceId: string) => boolean;
    /** The keys of this device: they sign what only the main device may say. */
    identity: () => DeviceIdentity;
    folder?: { writer: FolderWriter; reader: FolderReader; lookMs: number };
    /** The books changed, or a state has to be fetched again. */
    changed: () => void;
    log: (line: string) => void;
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const OTHER_VERSION = 'The devices run different versions of the app. Update them first.';
const refused = (answer: string): Reply => ({ status: 'refused', answer });
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export class CommandExchange {
    readonly #options: CommandExchangeOptions;
    readonly #outbox: Outbox;
    readonly #keys: SealingKeys;
    readonly #received = new Map<string, string>();
    readonly #running = new Map<string, Promise<Reply>>();
    /** Changes a server holds, and when to ask it again. The ones behind them go on. */
    readonly #kept = new Map<string, number>();
    #retryAt = 0;
    #lookedAt = 0;
    #trouble = '';
    readonly #timer: ReturnType<typeof setInterval>;
    #pumping: Promise<void> | undefined;
    #stopped = false;

    constructor(options: CommandExchangeOptions) {
        this.#options = options;
        this.#outbox = new Outbox(options.dir);
        this.#keys = new SealingKeys(options.identity);
        this.#timer = setInterval(() => this.#pump(), PUMP_MS);
    }

    stop(): void {
        this.#stopped = true;
        clearInterval(this.#timer);
        rmSync(join(this.#options.dir, 'received'), { recursive: true, force: true });
    }

    get #state(): ReturnType<typeof readVaultState> {
        return readVaultState(vaultStatePath(this.#options.dir));
    }

    // ── Receiving ──────────────────────────────────────────────────────────────────────────────

    /** Take a file that holds a change. Null when the file is something else. */
    offered(name: string): BlobDecision | null {
        if (!name.startsWith(BLOB_PREFIX)) return null;
        const dir = join(this.#options.dir, 'received');
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        return { accept: true, dir, maxBytes: MAX_COMMAND_BYTES };
    }

    stored(channel: Channel, name: string, path: string): void {
        this.#received.set(`${channel.device.id} ${name}`, path);
    }

    async answer(params: unknown, channel: Channel): Promise<Reply> {
        const { id } = z.object({ id: z.uuid() }).parse(params);
        const key = `${channel.device.id} ${BLOB_PREFIX}${id}`;
        const path = this.#received.get(key);
        if (!path) throw new RpcError('gone', 'The change did not arrive.');
        this.#received.delete(key);
        let read: ReturnType<typeof MessageSchema.safeParse>;
        try {
            read = MessageSchema.safeParse(unpackChange(readFileSync(path, 'utf-8')));
        } finally {
            rmSync(path, { force: true });
        }
        // Refused and not thrown: the sender would repeat it for ever.
        if (!read.success) return refused(OTHER_VERSION);
        const message = read.data;
        if (message.envelope.id !== id) throw new RpcError('bad-request', 'The change has another id.');
        const state = this.#state;
        const wrong = this.#misplaced(message);
        if (wrong) return refused(wrong);
        if (mayChangeBooks(state)) {
            return short(await this.#run(message, viaOf(message, channel.device.id)), (line) =>
                this.#options.log(line),
            );
        }
        // Not a refusal: the sender asks the real main device once it knows it.
        if (state.role !== 'server') throw new RpcError('not-main', 'This device does not change the books.');
        return this.#passOn({ ...message, from: channel.device.id });
    }

    #misplaced({ vaultId, from }: Message): string | null {
        if (vaultId !== this.#state.vaultId) return 'The change belongs to other books.';
        return from && this.#options.revoked(from) ? 'The device was revoked.' : null;
    }

    /** Run what copies left in the shared folder, in the order it was made. */
    async #takeFromFolder({ writer }: { writer: FolderWriter }): Promise<void> {
        const read = (await writer.changes((line) => this.#options.log(line))).flatMap((left) => {
            let message: ReturnType<typeof MessageSchema.safeParse>;
            try {
                message = MessageSchema.safeParse(unpackChange(left.text));
            } catch {
                return [];
            }
            // From a newer app: it stays until this one is updated.
            return message.success ? [{ left, message: message.data }] : [];
        });
        read.sort((a, b) => (a.message.envelope.id < b.message.envelope.id ? -1 : 1));
        for (const { left, message } of read) {
            if (this.#stopped) return;
            if (this.#waitsForEarlier(message, left, writer)) continue;
            const { id } = message.envelope;
            const wrong =
                message.kind === 'offline'
                    ? this.#misplaced(message)
                    : 'Only a change that can wait goes through the shared folder.';
            const reply = wrong ? refused(wrong) : await this.#run(message, viaOf(message, left.by));
            await writer.done(left, reply.status === 'refused' ? { id, answer: String(reply.answer) } : undefined);
            this.#options.log(`shared folder: a change was ${reply.status}`);
        }
    }

    #waitsForEarlier({ dependsOn }: Message, { leftAt }: LeftChange, writer: FolderWriter): boolean {
        if (Date.now() - leftAt > EARLIER_ONE_MS) return false;
        return dependsOn.some((id) => !this.#journalled(id) && !writer.refused(id));
    }

    /** Run a change of another device, on the main device. The same one sent twice runs once. */
    #run(message: Message, device: string): Promise<Reply> {
        const { id } = message.envelope;
        const running = this.#running.get(id) ?? this.#runOnce(message, device).finally(() => this.#running.delete(id));
        this.#running.set(id, running);
        return running;
    }

    async #runOnce(message: Message, device: string): Promise<Reply> {
        const { envelope, dependsOn, kind, sealed } = message;
        if (onlyAsks(message)) return this.#answerQuestion(kind, envelope);
        const known = this.#journalled(envelope.id);
        if (known) return { status: known.status, answer: known.answer };
        const action = this.#options.action(envelope.action);
        const goesPlain = action?.onCopy === 'live' || action?.onCopy === 'offline';
        const goesSealed = action?.onCopy === 'sealed' && sealed !== undefined && mayBeSealed(envelope.origin);
        if (!action || action.effects === 'read' || !(sealed ? goesSealed : goesPlain)) {
            return refused(`The main device does not take this from another device: ${envelope.action}.`);
        }
        if (action.schemaVersion !== envelope.schema) {
            return refused(OTHER_VERSION);
        }
        if (needsPersonThere(action, envelope.origin)) {
            return refused(`The assistant can only do this on the main device: ${action.name}.`);
        }
        if (envelope.input.path !== undefined) return refused('A file path means nothing on another device.');
        if (dependsOn.some((id) => this.#journalled(id)?.status !== 'accepted')) {
            return refused('It builds on a change that was not accepted.');
        }
        let { input } = envelope;
        if (sealed) {
            try {
                // What the action will see: the schema drops fields it does not know, so the checks
                // below must not find a secret or miss a path in one of them.
                input = action.input.parse(await this.#keys.open(sealed, envelope));
            } catch (err) {
                return refused(messageOf(err));
            }
            const missing = missingSecret(action, input);
            if (missing) return refused(`The ${missing} is missing. A stored one is not used for another device.`);
            if (pathField(input)) return refused('A file path means nothing on another device.');
        }
        const command = { ...envelope, input, device };
        // Its journal row follows the action, so a crash in between leaves only this note.
        const note = join(this.#options.dir, 'running', envelope.id);
        if (existsSync(note)) {
            const answer = 'The main device was interrupted while it did this. Check there whether it was done.';
            this.#journalRefusal(command, answer);
            rmSync(note, { force: true });
            return { status: 'rejected', answer };
        }
        if (action.effects === 'external') writePrivate(note, action.name);
        try {
            const { entry, answer } = await executeCommand(command, { action, dbPath: this.#options.ledgerPath() });
            if (sealed && entry.status === 'accepted') this.#keys.accepted();
            return { status: entry.status, answer };
        } catch (err) {
            return { status: 'rejected', answer: messageOf(err) };
        } finally {
            rmSync(note, { force: true });
            this.#options.changed();
        }
    }

    /** Answer a read, or give out a key. Nothing changes, so nothing is written down. */
    async #answerQuestion(
        kind: Message['kind'],
        { id, action: name, schema, input }: Message['envelope'],
    ): Promise<Reply> {
        const action = this.#options.action(name);
        const allowed =
            kind === 'key' ? action?.onCopy === 'sealed' : action?.onCopy === 'live' && action.effects === 'read';
        if (!action || !allowed) return refused(`The main device does not answer this: ${name}.`);
        if (action.schemaVersion !== schema) return refused(OTHER_VERSION);
        try {
            if (kind === 'key') return { status: 'accepted', answer: await this.#keys.offer(id, this.#state.vaultId!) };
            if (carriesSecret(input) || pathField(input))
                return refused('A secret or a file path does not belong here.');
            const parsed = action.input.safeParse(input);
            if (!parsed.success)
                return refused(`The input does not fit the schema of ${name}: ${parsed.error.message}`);
            const answer = (await action.run(parsed.data)) ?? null;
            if (tooLong(answer)) return refused('The answer is too long to send. Ask on the main device.');
            return { status: 'accepted', answer };
        } catch (err) {
            return refused(messageOf(err));
        }
    }

    #journalRefusal(command: CommandEnvelope, answer: string): void {
        const at = new Date().toISOString();
        const db = openLedger(this.#options.ledgerPath());
        try {
            const { preconditions: _checked, ...row } = command;
            appendCommand(db, { ...row, createdAt: row.createdAt ?? at, status: 'rejected', answer }, at);
        } finally {
            db.close();
        }
    }

    /** Hold a change of a client until the main device answered it. */
    async #passOn(message: Message): Promise<Reply> {
        const { id } = message.envelope;
        const known = this.#journalled(id);
        if (known) return { status: known.status, answer: known.answer };
        const held = this.#outbox.get(id);
        if (held && held.from !== message.from) return refused('Another device sent this change.');
        if (!held) {
            const envelope = { ...message.envelope, device: message.from! };
            // The clocks of two devices differ, and a question expires by this one.
            if (onlyAsks(message)) envelope.createdAt = new Date().toISOString();
            this.#outbox.put({ ...message, envelope, touches: [], state: 'queued', answer: null });
        }
        for (const until = Date.now() + ANSWER_MS; ; await pause(PUMP_MS)) {
            const entry = this.#outbox.get(id);
            const journalled = entry ? null : this.#journalled(id);
            if (journalled) return { status: journalled.status, answer: journalled.answer };
            if (!entry) return refused('The server no longer holds this change.');
            if (entry.state === 'accepted') {
                // A change stays until the received state shows it. An answer has nothing to wait for.
                if (onlyAsks(entry)) this.#outbox.remove(id);
                return { status: 'accepted', answer: entry.answer };
            }
            if (entry.state === 'conflict' || entry.state === 'rejected') {
                this.#outbox.remove(id);
                return { status: entry.state, answer: entry.answer };
            }
            if (this.#options.target() && Date.now() < until && !this.#stopped) continue;
            if (
                entry.kind !== 'offline' &&
                entry.state === 'queued' &&
                (await withdraw(this.#outbox, id, this.#options.dir))
            ) {
                return refused(SERVER_ALONE);
            }
            return { status: 'kept', answer: null };
        }
    }

    // ── Sending ────────────────────────────────────────────────────────────────────────────────

    #pump(): void {
        if (this.#pumping || this.#stopped) return;
        this.#pumping = this.#sendAll()
            .then(() => this.#lookIntoFolder())
            .catch((err: unknown) => this.#options.log(`changes were not sent: ${messageOf(err)}`))
            .finally(() => (this.#pumping = undefined));
    }

    async #lookIntoFolder(): Promise<void> {
        const { folder } = this.#options;
        if (!folder || Date.now() - this.#lookedAt < folder.lookMs) return;
        const state = this.#state;
        try {
            if (mayChangeBooks(state)) await this.#takeFromFolder(folder);
            else if (state.role !== 'main' && state.mainId && !this.#options.target()) {
                await this.#leaveInFolder(folder, state.mainId);
            }
            this.#trouble = '';
        } catch (err) {
            // Half a file, or a drive that was pulled out: the next look may find it whole.
            if (this.#trouble !== messageOf(err)) this.#options.log(`shared folder: ${messageOf(err)}`);
            this.#trouble = messageOf(err);
        }
        this.#lookedAt = Date.now();
    }

    /** Leave the waiting changes of a copy in the shared folder, and read there which ones were refused. */
    async #leaveInFolder({ reader }: { reader: FolderReader }, mainId: string): Promise<void> {
        for (const entry of this.#outbox.list()) {
            if (this.#stopped) return;
            const { id } = entry.envelope;
            const open = entry.state === 'queued' || entry.state === 'sent';
            if (!open || entry.kind !== 'offline' || entry.vaultId !== this.#state.vaultId) continue;
            if (entry.from !== null && this.#options.revoked(entry.from)) continue;
            const refusal = await reader.refusal(mainId, id);
            if (refusal !== null) {
                await this.#answered(entry, refused(refusal));
                continue;
            }
            const { vaultId, from, kind, dependsOn, envelope } = entry;
            const change = packChange({ vaultId, from, kind, dependsOn, envelope });
            // Under the lock, so nobody takes it back while it goes out.
            await withVaultLock(this.#options.dir, async () => {
                if (!this.#outbox.get(id) || !(await reader.put(mainId, id, change))) return;
                if (entry.state === 'queued') this.#outbox.update(id, { state: 'sent' });
            });
        }
    }

    /** One after the other: a later change may build on an earlier one. */
    async #sendAll(): Promise<void> {
        for (const entry of this.#outbox.list()) {
            if (this.#stopped) return;
            // Whoever asked this no longer waits for the answer.
            if (onlyAsks(entry) && Date.now() - Date.parse(entry.envelope.createdAt ?? '') > ANSWER_MS) {
                this.#outbox.remove(entry.envelope.id);
                continue;
            }
            if (entry.state !== 'queued' && entry.state !== 'sent') continue;
            // Revoked since it handed the change over: it goes nowhere any more.
            if (entry.from !== null && this.#options.revoked(entry.from)) {
                this.#outbox.remove(entry.envelope.id);
                continue;
            }
            const state = this.#state;
            if (mayChangeBooks(state)) {
                await this.#adopt(entry);
                continue;
            }
            const channel = this.#options.target();
            if (!channel || this.#retryAt > Date.now()) return;
            if ((this.#kept.get(entry.envelope.id) ?? 0) > Date.now()) continue;
            if (entry.vaultId !== state.vaultId) {
                this.#outbox.update(entry.envelope.id, {
                    state: 'rejected',
                    answer: 'The change was made in other books.',
                });
                continue;
            }
            if (!(await this.#send(entry, channel))) return;
        }
    }

    /** False when the ones behind it have to wait. */
    async #send(entry: OutboxEntry, channel: Channel): Promise<boolean> {
        const { id } = entry.envelope;
        const { dir } = this.#options;
        // Under the lock, so nobody takes it back while it goes out.
        const taken = await withVaultLock(dir, async () => {
            if (!this.#outbox.get(id)) return false;
            this.#outbox.update(id, { state: 'sent' });
            return true;
        });
        if (!taken) return true;
        const { vaultId, from, kind, dependsOn, envelope, sealed } = entry;
        let reply: Reply;
        try {
            const message = new TextEncoder().encode(packChange({ vaultId, from, kind, dependsOn, envelope, sealed }));
            await channel.sendBlob({ name: `${BLOB_PREFIX}${id}`, size: message.length }, message);
            reply = ReplySchema.parse(await channel.request(METHOD_COMMAND, { id }, ANSWER_MS));
        } catch (err) {
            this.#retryAt = Date.now() + RETRY_MS;
            this.#options.log(`${channel.device.name}: a change was not taken yet: ${messageOf(err)}`);
            return false;
        }
        if (reply.status === 'kept') {
            this.#kept.set(id, Date.now() + ASK_AGAIN_MS);
            return true;
        }
        this.#kept.delete(id);
        await this.#answered(entry, reply);
        return true;
    }

    async #answered({ envelope: { id }, kind, waits, from }: OutboxEntry, reply: Reply): Promise<void> {
        await withVaultLock(this.#options.dir, async () => {
            // The state that shows the change can be faster than the answer: then it is settled already.
            if (this.#outbox.get(id)?.state === 'settled') return;
            const refusal = reply.status === 'refused';
            this.#outbox.update(id, {
                state: refusal ? 'rejected' : (reply.status as 'accepted'),
                answer: reply.answer,
            });
            // Shown here, but no journal will name it: only the received state takes it away again.
            if (refusal && kind === 'offline' && !waits && from === null) this.#fetchAgain();
        });
    }

    #fetchAgain(): void {
        const path = vaultStatePath(this.#options.dir);
        writeVaultState({ ...readVaultState(path), stale: true }, path);
        this.#options.changed();
    }

    /**
     * This device became the main device: what clients left here runs now, by the same rules, and so does
     * what this device itself kept for the former one.
     */
    async #adopt(entry: OutboxEntry): Promise<void> {
        const { id } = entry.envelope;
        const own = entry.from === null;
        if ((own && !entry.waits) || entry.vaultId !== this.#state.vaultId) return;
        if (onlyAsks(entry)) return this.#outbox.remove(id);
        const from = entry.from ?? this.#options.identity().deviceId;
        const reply = await this.#run(entry as OutboxEntry & Message, from);
        if (own && reply.status !== 'accepted') this.#outbox.update(id, { state: 'rejected', answer: reply.answer });
        else this.#outbox.remove(id);
        this.#options.log(`a change held for ${own ? 'the former main device' : 'a client'} was ${reply.status}`);
    }

    // ── After a received state ─────────────────────────────────────────────────────────────────

    /**
     * Compare the outbox with the journal of the state just taken over, and show the changes again
     * that are not in it. The caller holds the vault lock.
     */
    async settle(): Promise<void> {
        for (const entry of this.#outbox.list()) {
            const { id } = entry.envelope;
            const row = this.#journalled(id);
            if (row?.status === 'accepted') {
                // Somebody may be waiting for the answer of a live change of this device.
                if (entry.kind === 'live' && entry.from === null) {
                    if (entry.state !== 'settled') this.#outbox.update(id, { state: 'settled', answer: row.answer });
                    else if (Date.now() - Date.parse(entry.changedAt) > SETTLED_KEPT_MS) this.#outbox.remove(id);
                } else this.#outbox.remove(id);
            } else if (row && OPEN.includes(entry.state)) {
                this.#outbox.update(id, { state: row.status, answer: row.answer });
            } else if (row || entry.waits) {
                continue;
            } else if (entry.kind === 'offline' && entry.from === null && OPEN.includes(entry.state)) {
                await this.#showAgain(entry.envelope);
            }
        }
    }

    /**
     * Note what this device changed as the main device and the new one never got. What it created goes
     * out as a change. The rest is only shown: nobody knows any more what a changed row looked like.
     */
    keepUnshared(receivedLedger: string, vaultId: string): void {
        const known = new Set(journalOf(receivedLedger).map((row) => row.id));
        const sent: OutboxEntry[] = [];
        for (const row of journalOf(this.#options.ledgerPath())) {
            if (known.has(row.id) || row.status !== 'accepted') continue;
            const action = this.#options.action(row.action);
            if (action?.onCopy === 'here') continue;
            const given = row.input as Record<string, unknown>;
            const created = (row.answer as { id?: unknown } | null)?.id;
            const id = typeof created === 'string' ? created : undefined;
            const input = action ? prepareOffline(action, given, new Date(row.createdAt), id) : given;
            const dependsOn = buildsOn(sent, input);
            const creates = !!action?.offline?.newId && input !== given && id !== undefined;
            const goes = action?.onCopy === 'offline' && input.path === undefined && (creates || dependsOn.length > 0);
            const entry = this.#outbox.put({
                envelope: { ...row, input, preconditions: [] },
                vaultId,
                from: null,
                kind: 'offline',
                touches: action ? touchedIds(action, input) : [],
                dependsOn,
                state: goes ? 'queued' : 'not-shared',
                answer: null,
            });
            if (goes) sent.push(entry);
        }
    }

    async #showAgain(envelope: CommandEnvelope): Promise<void> {
        const action = this.#options.action(envelope.action);
        try {
            // Without its preconditions: whether it still fits is for the main device to say.
            await runWithoutJournal({ ...envelope, preconditions: [] }, { action, dbPath: this.#options.ledgerPath() });
        } catch (err) {
            this.#options.log(`a waiting change does not fit the received state: ${messageOf(err)}`);
        }
    }

    #journalled(id: string): CommandJournalEntry | null {
        const db = openLedger(this.#options.ledgerPath());
        try {
            return getCommandById(db, id);
        } finally {
            db.close();
        }
    }
}

/** The device a change comes from, and the one that brought it. */
const viaOf = ({ from }: Message, by: string): string => (from ? `${from} via ${by}` : by);

/** The whole journal, oldest first. */
function journalOf(ledgerPath: string): CommandJournalEntry[] {
    const db = openLedger(ledgerPath);
    try {
        return listCommands(db, { limit: Number.MAX_SAFE_INTEGER });
    } finally {
        db.close();
    }
}

function tooLong(answer: unknown): boolean {
    return (JSON.stringify(answer) ?? '').length > MAX_ANSWER_CHARS;
}

function short(reply: Reply, log: (line: string) => void): Reply {
    if (!tooLong(reply.answer)) return reply;
    log('an answer was too long to send, so it was left out');
    return { ...reply, answer: null };
}

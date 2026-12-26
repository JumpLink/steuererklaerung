/**
 * Where the assistant keeps what it writes: one folder of the app's own data directory, 0700, used for nothing
 * else. lotsman puts the conversations with their full text, a downloaded agent and that agent's login there.
 *
 * Apart from `lotsman-embed.ts` because the backup asks too, and a backup must not load an agent library.
 */

import { join } from 'node:path';

import { userDataDir } from '../../paths.ts';

/** Subdirectory of the app's data directory that is lotsman's alone. */
export const LOTSMAN_DATA_DIR_NAME = 'assistant-agent';

/** `<app data dir>/assistant-agent`. */
export function lotsmanDataRoot(appDataDir: string = userDataDir()): string {
    return join(appDataDir, LOTSMAN_DATA_DIR_NAME);
}

/** The conversations in it, which nothing can make again. The agent's login lies elsewhere and is not named here. */
export function assistantConversationPaths(root: string = lotsmanDataRoot()): { file: string; dir: string } {
    return { file: join(root, 'data', 'sessions.json'), dir: join(root, 'data', 'sessions.d') };
}

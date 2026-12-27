/**
 * What the window and its pages know about this installation without asking again: {@link AppState}. Who
 * opens the window reads it first and hands it over with {@link useAppState}; after a write that changes it,
 * {@link refreshAppState} reads it anew.
 */

import { reads } from '../read/index.ts';
import type { AppState } from '../read/models.ts';
import { afterTheLast } from './after-the-last.ts';

let state: AppState | null = null;

export function useAppState(read: AppState): void {
    state = read;
}

export function appState(): AppState {
    if (!state) throw new Error('The state of the app was asked for before it was read.');
    return state;
}

/** Null where no window was opened: a story, a test. */
export function appStateIfRead(): AppState | null {
    return state;
}

/** Read it again, for after a write. */
export const refreshAppState = afterTheLast(async (): Promise<AppState> => {
    state = await reads.appState();
    return state;
});

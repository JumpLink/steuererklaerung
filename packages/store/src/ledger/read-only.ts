/**
 * Whether this process may change the shared books.
 *
 * On a device that follows a main device (ADR 0006) the local store is a copy: the next state from
 * the main device replaces it, so a write that did not travel would vanish without a word. The app
 * says so once through {@link setStoreReadOnly}; the ledger then opens with `query_only` and every
 * file writer refuses. A writer nobody thought of fails loudly instead of losing data.
 */

let check: () => boolean = () => false;
let allowed = 0;

export class StoreReadOnlyError extends Error {
  readonly detail = { code: 'store-read-only' };
  constructor() {
    super('This device holds a copy of the books. Changes are made on the main device.');
    this.name = 'StoreReadOnlyError';
  }
}

/** Install the question "is the local store only a copy?". Asked on every open and every write. */
export function setStoreReadOnly(fn: () => boolean): void {
  check = fn;
}

export function storeIsReadOnly(): boolean {
  return allowed === 0 && check();
}

/** Throw when the local store is only a copy. */
export function assertStoreWritable(): void {
  if (storeIsReadOnly()) throw new StoreReadOnlyError();
}

/** Like {@link withStoreWrites}, for work that waits in between. */
export async function withStoreWritesAsync<T>(fn: () => Promise<T>): Promise<T> {
  allowed++;
  try {
    return await fn();
  } finally {
    allowed--;
  }
}

/** Run a synchronous write that belongs to THIS device (the approval queue) or takes a state over. */
export function withStoreWrites<T>(fn: () => T): T {
  allowed++;
  try {
    return fn();
  } finally {
    allowed--;
  }
}

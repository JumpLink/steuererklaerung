import { renameSync, writeFileSync } from 'node:fs';

import { assertStoreWritable } from '../ledger/read-only.ts';

/** Replace a store file so that a reader sees the old or the new content, never half of it. */
export function writeStoreFile(path: string, content: string): void {
  assertStoreWritable();
  const part = `${path}.${process.pid}.tmp`;
  writeFileSync(part, content);
  renameSync(part, path);
}

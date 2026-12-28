/**
 * What crosses the thread boundary between the window and the scan worker. NativeScript sends messages as
 * JSON, in which a photo would become a list of numbers. So bytes travel as files, and the one who gets
 * the message reads them and removes them.
 */
import { readAll, toJava } from "./bytes";

declare const com: any;
declare const java: any;

export interface Request {
  call: number;
  method: string;
  args: unknown[];
}

export type Answer = { call: number; value: unknown } | { call: number; error: string };

const FILE = "bytes-in-file";

/** Private to the app. */
function folder(): any {
  const cache = com.tns.NativeScriptApplication.getInstance().getCacheDir();
  const own = new java.io.File(cache, "scan-messages");
  own.mkdirs();
  return own;
}

function asFile(content: Uint8Array): Record<string, string> {
  const file = java.io.File.createTempFile("message", null, folder());
  const output = new java.io.FileOutputStream(file);
  try {
    output.write(toJava(content));
  } finally {
    output.close();
  }
  return { [FILE]: file.getName() };
}

function fromFile(name: string): Uint8Array {
  const file = new java.io.File(folder(), name);
  const content = readAll(new java.io.FileInputStream(file));
  file.delete();
  return content;
}

function each(value: unknown, change: (value: object) => unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  const changed = change(value);
  if (changed !== undefined) return changed;
  if (Array.isArray(value)) return value.map((item) => each(item, change));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, each(item, change)]));
}

export const pack = <T>(message: T): T =>
  each(message, (value) => (value instanceof Uint8Array ? asFile(value) : undefined)) as T;

export const unpack = <T>(message: T): T =>
  each(message, (value) => (FILE in value ? fromFile(String(value[FILE])) : undefined)) as T;

/** What a worker that was stopped left behind. */
export function forgetMessages(): void {
  for (const file of Array.from(folder().listFiles() ?? []) as any[]) file.delete();
}

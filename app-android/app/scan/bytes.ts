/** Bytes between JavaScript and Java, in one piece: one by one, those of a photo would take minutes. */
declare const java: any;

/** A Java buffer and the same memory seen from JavaScript. */
export function sharedBuffer(size: number): { buffer: any; bytes: Uint8Array<ArrayBuffer> } {
  const buffer = java.nio.ByteBuffer.allocateDirect(size);
  return { buffer, bytes: new Uint8Array((ArrayBuffer as any).from(buffer)) };
}

/** A copy as a Java `byte[]`. */
export function toJava(content: Uint8Array): any {
  const { buffer, bytes } = sharedBuffer(content.length);
  bytes.set(content);
  const array = (Array as any).create("byte", content.length);
  buffer.get(array);
  return array;
}

/** Everything a Java stream has, which is closed then. */
export function readAll(input: any): Uint8Array<ArrayBuffer> {
  const collected = new java.io.ByteArrayOutputStream();
  try {
    const block = (Array as any).create("byte", 1 << 16);
    for (let size = input.read(block); size >= 0; size = input.read(block)) collected.write(block, 0, size);
  } finally {
    input.close();
  }
  return fromJava(collected);
}

/** What was written to a `ByteArrayOutputStream`. */
export function fromJava(written: any): Uint8Array<ArrayBuffer> {
  const { buffer, bytes } = sharedBuffer(written.size());
  buffer.put(written.toByteArray());
  return bytes;
}

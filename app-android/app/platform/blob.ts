/**
 * A `Blob` that holds what it was given. NativeScript's copies the whole memory behind a view: a `Buffer` cut
 * out of a larger one would send its neighbours along, and arrive as a broken file. Its `arrayBuffer` answers
 * with a `Uint8Array`.
 */
const NativeBlob = globalThis.Blob;

const exact = (part: BlobPart): BlobPart =>
  ArrayBuffer.isView(part) ? new Uint8Array(part.buffer, part.byteOffset, part.byteLength).slice() : part;

const { arrayBuffer } = NativeBlob.prototype;
NativeBlob.prototype.arrayBuffer = async function (this: Blob) {
  return new Uint8Array(await arrayBuffer.call(this)).slice().buffer;
};

// Not a class of its own: NativeScript's `fetch` makes blobs with the original one and has to know them again.
globalThis.Blob = new Proxy(NativeBlob, {
  construct(target, [parts = [], options]: [BlobPart[]?, BlobPropertyBag?], made) {
    const blob = new target(parts.map(exact), options);
    // The constructor writes a field that a class derived from it may have as read only (`File` of gjsify).
    return Object.setPrototypeOf(blob, made.prototype) as Blob;
  },
});

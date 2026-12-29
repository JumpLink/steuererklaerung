/**
 * What the core needs and NativeScript lacks: web streams, a `Response` that reads them (its own turns a
 * stream into the text "[object ReadableStream]", without an error) and has a `body`, and a complete
 * `crypto.subtle`.
 */
import { Buffer } from "node:buffer";
import { Crypto as WebCrypto } from "@gjsify/webcrypto";
import * as streams from "@gjsify/web-streams";

const scope = globalThis as unknown as Record<string, unknown>;
scope.Buffer ??= Buffer;
Object.defineProperty(globalThis, "crypto", { value: new WebCrypto(), configurable: true, writable: true });
for (const name of [
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "TextEncoderStream",
  "TextDecoderStream",
  "ByteLengthQueuingStrategy",
  "CountQueuingStrategy",
] as const) {
  scope[name] ??= streams[name];
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) chunks.push(next.value);
  const all = new Uint8Array(chunks.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

const NativeResponse = globalThis.Response;

// An answer of `fetch` is whole when it arrives, so its body is a stream of one piece.
Object.defineProperty(NativeResponse.prototype, "body", {
  configurable: true,
  get(this: Response) {
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const bytes = new Uint8Array(await this.arrayBuffer());
        if (bytes.length > 0) controller.enqueue(bytes);
        controller.close();
      },
    });
  },
});

class StreamResponse extends NativeResponse {
  readonly #stream: ReadableStream<Uint8Array> | null;
  #used = false;

  constructor(body?: BodyInit | null, init?: ResponseInit) {
    const stream = body instanceof ReadableStream ? body : null;
    super(stream ? null : body, init);
    this.#stream = stream;
  }

  override get body(): ReadableStream<Uint8Array<ArrayBuffer>> | null {
    return (this.#stream ?? super.body) as ReadableStream<Uint8Array<ArrayBuffer>> | null;
  }

  #take(stream: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
    if (this.#used) return Promise.reject(new TypeError("Body already used"));
    this.#used = true;
    return collect(stream);
  }

  override async arrayBuffer(): Promise<ArrayBuffer> {
    return this.#stream ? (await this.#take(this.#stream)).buffer : super.arrayBuffer();
  }

  override async text(): Promise<string> {
    return this.#stream ? new TextDecoder().decode(await this.#take(this.#stream)) : super.text();
  }

  override async json(): Promise<unknown> {
    return this.#stream ? JSON.parse(await this.text()) : super.json();
  }

  override async blob(): Promise<Blob> {
    return this.#stream ? new Blob([await this.arrayBuffer()]) : super.blob();
  }
}

globalThis.Response = StreamResponse as typeof Response;

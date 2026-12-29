/**
 * `fetch` as the core uses it. NativeScript's sends a text, an `ArrayBuffer` and nothing else: bytes in a
 * `Uint8Array` and the fields of a form are left out without an error, and a form loses its files before that.
 * It also follows every redirect, whatever the caller asked for.
 */
import "./blob";
import { FormData as CompleteFormData, formDataToBlob } from "@gjsify/formdata";

globalThis.FormData = CompleteFormData as unknown as typeof FormData;

/** NativeScript's own options of a request; `XMLHttpRequest` has no public way to them. */
interface Options {
  _options: { dontFollowRedirects?: boolean };
}

let follow = true;
const NativeRequest = globalThis.XMLHttpRequest;

globalThis.XMLHttpRequest = class extends NativeRequest {
  override open(method: string, url: string | URL): void {
    super.open(method, String(url), true);
    if (!follow) (this as unknown as Options)._options.dontFollowRedirects = true;
  }
};

/** A body as NativeScript can send it, and the type that belongs to it. */
async function sendable(body: BodyInit | null | undefined): Promise<{ body: BodyInit | null | undefined; type?: string }> {
  if (body instanceof URLSearchParams) return { body: body.toString(), type: "application/x-www-form-urlencoded;charset=UTF-8" };
  if (ArrayBuffer.isView(body)) return { body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice().buffer };
  const blob = body instanceof FormData ? formDataToBlob(body as never) : body;
  if (blob instanceof Blob) return { body: await blob.arrayBuffer(), type: blob.type };
  return { body };
}

const nativeFetch = globalThis.fetch;

globalThis.fetch = async (input, init = {}) => {
  const { body, type } = await sendable(init.body);
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
  if (type && !headers.has("content-type")) headers.set("Content-Type", type);
  // The request is opened before `fetch` returns, so no other one can come in between.
  follow = (init.redirect ?? "follow") === "follow";
  let answering: Promise<Response>;
  try {
    answering = nativeFetch(input, { ...init, body, headers });
  } finally {
    follow = true;
  }
  const answer = await answering;
  if (init.redirect === "error" && answer.status >= 300 && answer.status < 400 && answer.headers.has("location"))
    throw new TypeError("The answer is a redirect");
  return answer;
};

/** Requests as the core sends them, against a server on the phone that speaks plain HTTP like a scanner in the network. */
import { describe, expect, it } from "@gjsify/unit";
import { createServer, type AddressInfo } from "node:net";

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

function joined(parts: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

const REDIRECT = "HTTP/1.1 302 Found\r\nLocation: /elsewhere\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";

/** Answers every request with `answer`, with the bytes the request carried, or `/` with another address. */
async function withServer(answer: Uint8Array | "echo" | "redirect", use: (url: string) => Promise<void>): Promise<void> {
  const server = createServer((socket) => {
    let request = new Uint8Array();
    socket.on("data", (chunk: Uint8Array) => {
      request = joined([request, chunk]) as typeof request;
      const text = String.fromCharCode(...request);
      const body = text.indexOf("\r\n\r\n") + 4;
      if (body < 4 || request.length - body < Number(/content-length: *(\d+)/i.exec(text)?.[1] ?? 0)) return;
      if (answer === "redirect" && text.startsWith("GET / ")) return void socket.end(ascii(REDIRECT));
      const sent = typeof answer === "string" ? request.slice(body) : answer;
      socket.end(joined([ascii(`HTTP/1.1 200 OK\r\nContent-Length: ${sent.length}\r\nConnection: close\r\n\r\n`), sent]));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  } finally {
    server.close();
  }
}

/** Every byte there is, so that none can be lost or read as text. */
const BYTES = Uint8Array.from({ length: 512 }, (_, i) => i % 256);
const post = async (url: string, body: BodyInit): Promise<string> =>
  String.fromCharCode(...new Uint8Array(await (await fetch(url, { method: "POST", body })).arrayBuffer()));

export default async () => {
  await describe("a request from the phone", async () => {
    await it("reaches an address without https, and its answer can be read piece by piece", async () => {
      await withServer(BYTES, async (url) => {
        const reader = (await fetch(url)).body?.getReader();
        const parts: Uint8Array[] = [];
        for (let next = await reader?.read(); next && !next.done; next = await reader?.read()) parts.push(next.value);
        expect(Array.from(joined(parts))).toStrictEqual(Array.from(BYTES));
      });
    });

    await it("gives the bytes and the text of an answer as they were sent", async () => {
      await withServer(BYTES, async (url) => {
        expect(Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer()))).toStrictEqual(Array.from(BYTES));
      });
      await withServer(new TextEncoder().encode("Büro 12,50 €"), async (url) => {
        expect(await (await fetch(url)).text()).toBe("Büro 12,50 €");
      });
    });

    await it("sends a form with a file", async () => {
      await withServer("echo", async (url) => {
        const form = new FormData();
        form.append("file", new Blob([BYTES], { type: "application/pdf" }), "receipt.pdf");
        form.append("title", "Büro");
        const sent = await post(url, form);
        expect(sent.includes('filename="receipt.pdf"')).toBe(true);
        expect(sent.includes(String.fromCharCode(...BYTES))).toBe(true);
        expect(sent.includes(String.fromCharCode(...new TextEncoder().encode("Büro")))).toBe(true);
      });
    });

    await it("sends bytes as they are", async () => {
      await withServer("echo", async (url) => {
        const all = String.fromCharCode(...BYTES);
        expect(await post(url, BYTES)).toBe(all);
        // A view sends what it shows, not the memory around it.
        expect(await post(url, BYTES.subarray(200, 300))).toBe(all.slice(200, 300));
        expect(await post(url, new Blob([BYTES.subarray(200, 300)]))).toBe(all.slice(200, 300));
        expect(await post(url, new URLSearchParams({ grant: "a b" }))).toBe("grant=a+b");
      });
    });

    await it("goes elsewhere only when it may", async () => {
      await withServer("redirect", async (url) => {
        expect((await fetch(url)).status).toBe(200);
        let refused = false;
        await fetch(url, { redirect: "error" }).catch(() => (refused = true));
        expect(refused).toBe(true);
      });
    });
  });
};

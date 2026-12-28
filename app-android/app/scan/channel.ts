/** The desktop's `scan/channel.ts` on a phone: starts the scan worker of NativeScript. */
import type { ScanApi } from "../../../app/src/frontends/desktop/scan/protocol.ts";
import type { WorkerChannel } from "../../../app/src/frontends/desktop/worker/client.ts";
import { type Answer, forgetMessages, pack, unpack } from "./messages";
import workerUrl from "./scan.worker.ts?worker&url";

interface Waiting {
  resolve(value: never): void;
  reject(error: Error): void;
}

export function scanChannel(): WorkerChannel<ScanApi> {
  // Not `new Worker(new URL(…))`: @nativescript/vite does not recognise what Rolldown makes of that, and the
  // app looks for the file outside itself.
  const worker = new Worker(`~${workerUrl}`);
  const waiting = new Map<number, Waiting>();
  let calls = 0;

  worker.onmessage = ({ data }: { data: Answer }) => {
    const asked = waiting.get(data.call);
    waiting.delete(data.call);
    if ("error" in data) asked?.reject(new Error(data.error));
    else asked?.resolve(unpack(data).value as never);
  };
  // The window's client then gives this worker up and starts another one.
  worker.onerror = (error) => {
    for (const { reject } of waiting.values()) reject(new Error(error.message));
    waiting.clear();
  };

  const ask =
    (method: keyof ScanApi) =>
    (...args: unknown[]): Promise<never> => {
      const call = ++calls;
      return new Promise((resolve, reject) => {
        waiting.set(call, { resolve, reject });
        worker.postMessage(pack({ call, method, args }));
      });
    };

  return {
    api: { open: ask("open"), preview: ask("preview"), finish: ask("finish"), close: ask("close") },
    close(): void {
      worker.terminate();
      forgetMessages();
    },
  };
}

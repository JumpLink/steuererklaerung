/** The desktop's `scan/scanner.ts` on a phone: the same steps, with Android's pictures and messages. */
import { createScanApi } from "../../../app/src/frontends/desktop/scan/api.ts";
import type { ScanApi } from "../../../app/src/frontends/desktop/scan/protocol.ts";
import { type Answer, pack, type Request, unpack } from "./messages";
import { paperWeights, textModel } from "./model-files";
import { decode, encode } from "./pictures";

// A larger photo does not fit into the memory of an old phone.
const api = createScanApi({ decode, encode, paperWeights, textModel, photoSize: 3000 });

const scope = globalThis as unknown as { onmessage: unknown; postMessage(answer: Answer): void };
scope.onmessage = async ({ data }: { data: Request }) => {
  const { call } = data;
  try {
    const { method, args } = unpack(data);
    const run = api[method as keyof ScanApi] as (...args: unknown[]) => Promise<unknown>;
    scope.postMessage(pack({ call, value: await run(...args) }));
  } catch (error) {
    scope.postMessage({ call, error: error instanceof Error ? error.message : String(error) });
  }
};

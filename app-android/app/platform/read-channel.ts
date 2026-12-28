/**
 * The desktop reads its books in a worker, so that a long sum does not stop the window. A worker here would
 * need the GObject engine and the setup of `app/platform` a second time; the phone reads in its one process.
 */
import { createReadApi } from "../../../app/src/frontends/desktop/read/api.ts";
import type { ReadApi } from "../../../app/src/frontends/desktop/read/protocol.ts";
import type { WorkerChannel } from "../../../app/src/frontends/desktop/worker/client.ts";

export function workerChannel(): WorkerChannel<ReadApi> {
  return { api: createReadApi(), close() {} };
}

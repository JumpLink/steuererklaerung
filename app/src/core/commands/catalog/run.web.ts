/** The writes of a window in a browser: the server runs the action (`frontends/web/window/`). */

import { webRunAction } from '../../../frontends/web/window/client.ts';

export type { RunActionOptions } from './run.ts';

export const runAction = webRunAction();

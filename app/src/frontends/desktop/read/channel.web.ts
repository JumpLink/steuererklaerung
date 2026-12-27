/** The reads of a window in a browser: the server answers them (`frontends/web/window/`). */

import { webReadChannel } from '../../web/window/client.ts';

export const workerChannel = () => webReadChannel();

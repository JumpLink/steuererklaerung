/**
 * Everything the shared code of the desktop app needs before its first module runs. The order counts,
 * and it is why `app.ts` imports this first.
 */
import "./process";
import "./intl";
import "../engine";
import "./directory";
import "./web";
import "./requests";

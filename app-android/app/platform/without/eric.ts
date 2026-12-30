/**
 * ERiC on a phone: there is none. ELSTER publishes the library for desktop processors only, so the main
 * device checks and sends for the phone (`vault/sealed.ts`). What needs no library stays the real code.
 */
import { EricNotAvailableError } from "../../../../packages/eric/src/errors.ts";

export * from "../../../../packages/eric/src/errors.ts";
export * from "../../../../packages/eric/src/paths.ts";
export * from "../../../../packages/eric/src/send.ts";
export * from "../../../../packages/eric/src/setup.ts";
export * from "../../../../packages/eric/src/types.ts";

const missing = (): never => {
  throw new EricNotAvailableError("ERiC does not exist for Android. The main device does this.");
};

export {
  missing as checkIBAN,
  missing as checkSteuernummer,
  missing as checkXml,
  missing as decodeData,
  missing as getErrorText,
  missing as getVersion,
  missing as initializeEric,
  missing as sendXml,
  missing as shutdownEric,
  missing as validateXml,
};

/** A page has no environment. The shared code reads its switches from here and finds none. */

(globalThis as { process?: unknown }).process ??= { env: {}, argv: [], platform: 'browser', versions: {} };

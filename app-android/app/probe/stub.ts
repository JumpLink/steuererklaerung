const any: any = new Proxy({}, { get: (_t, k) => (k === "EllipsizeMode" ? { NONE: "none", START: "start", MIDDLE: "middle", END: "end" } : k === "WrapMode" ? { WORD: "word", CHAR: "char", WORD_CHAR: "word-char" } : undefined) });
export default any;
export const hasTestmerker = () => false;
export const ericPlatformKnown = () => false;
export const setConfiguredEricHome = () => {};
export const bundledHerstellerId = () => undefined;
export const bundledHerstellerIdSource = () => undefined;

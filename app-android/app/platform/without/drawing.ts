/**
 * Cairo, Pango, GdkPixbuf and GStreamer on a phone: Android draws, prints and takes pictures itself.
 * Modules read some constants while they load; a call fails.
 */
const constants: Record<string, Record<string, string>> = {
  EllipsizeMode: { NONE: "none", START: "start", MIDDLE: "middle", END: "end" },
  WrapMode: { WORD: "word", CHAR: "char", WORD_CHAR: "word-char" },
};
export default constants;

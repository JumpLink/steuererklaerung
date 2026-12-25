import rewritePattern from "regexpu-core";
import type { Plugin } from "vite";

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** The regex literals with a `\p{…}` class in a parsed module, written out as plain ranges. */
function editsIn(node: unknown, edits: Edit[]): Edit[] {
  if (Array.isArray(node)) {
    for (const child of node) editsIn(child, edits);
  } else if (node && typeof node === "object") {
    const { type, regex, start, end } = node as {
      type?: string;
      regex?: { pattern: string; flags: string };
      start: number;
      end: number;
    };
    if (type === "Literal" && regex) {
      if (/\\p\{/i.test(regex.pattern)) {
        let flags = regex.flags;
        const pattern = rewritePattern(regex.pattern, regex.flags, {
          unicodePropertyEscapes: "transform",
          unicodeSetsFlag: "transform",
          onNewFlags: (changed) => {
            flags = changed;
          },
        });
        edits.push({ start, end, text: `/${pattern}/${flags}` });
      }
    } else for (const child of Object.values(node)) editsIn(child, edits);
  }
  return edits;
}

/**
 * NativeScript's V8 has no Unicode data: a module with `/\p{L}/u` in it does not even compile there.
 * The shared code keeps its literals; this writes them out for the phone.
 */
export function unicodeClasses(): Plugin {
  return {
    name: "steuer:unicode-classes",
    transform(code, id) {
      if (!/\\p\{/i.test(code) || !/\.[cm]?[jt]s(\?|$)/.test(id)) return;
      let out = code;
      for (const { start, end, text } of editsIn(this.parse(code), []).sort((a, b) => b.start - a.start)) {
        out = out.slice(0, start) + text + out.slice(end);
      }
      return out === code ? undefined : { code: out, map: null };
    },
  };
}

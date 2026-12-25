/**
 * The order of German and English texts, as ICU has it, without a call into Java. Sorting 2000 names
 * through Android's collator took seconds in a debug build on the emulator: every comparison crosses over.
 *
 * Three levels, each decided only when the one before is equal: the letters, their accents, their case.
 * A character adds a piece to each level, and a level is compared as one text.
 */

/** Everything with a letter of its own, smallest first. */
const ORDER = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789abcdefghijklmnopqrstuvwxyz";

type Levels = readonly [letters: string, accents: string, forms: string];

const levels = new Map<string, Levels>();
for (const [index, char] of [...ORDER].entries()) {
  const letter = String.fromCharCode(index + 1);
  levels.set(char, [letter, "0", "0"]);
  if (char >= "a" && char <= "z") levels.set(char.toUpperCase(), [letter, "0", "1"]);
}
for (const [umlaut, base] of ["äa", "öo", "üu"]) {
  const [letter] = levels.get(base)!;
  levels.set(umlaut, [letter, "01", "00"]);
  levels.set(umlaut.toUpperCase(), [letter, "01", "10"]);
}
// "ss", with something like an accent between the two.
levels.set("ß", [levels.get("s")![0].repeat(2), "010", "222"]);

function weigh(text: string): Levels | undefined {
  let letters = "";
  let accents = "";
  let forms = "";
  for (const char of text) {
    const known = levels.get(char);
    if (!known) return undefined;
    letters += known[0];
    accents += known[1];
    forms += known[2];
  }
  return [letters, accents, forms];
}

/** -1, 0 or 1, or `undefined` when a character is not in the table and ICU has to say. */
export function compareLatin(a: string, b: string): number | undefined {
  if (a === b) return 0;
  const left = weigh(a);
  const right = left && weigh(b);
  if (!right) return undefined;
  for (let level = 0; level < 3; level++) {
    if (left[level] !== right[level]) return left[level] < right[level] ? -1 : 1;
  }
  return 0;
}

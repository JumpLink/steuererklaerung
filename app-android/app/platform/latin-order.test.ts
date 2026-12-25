import assert from "node:assert/strict";
import { test } from "node:test";

import { compareLatin } from "./latin-order.ts";

const known = [..." _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0129abeosuzABEOSUZäöüÄÖÜß"];

/** The same numbers on every run, so a failure can be repeated. */
function* numbers(seed: number): Generator<number, never> {
  for (;;) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    yield seed >>> 8;
  }
}

for (const locale of ["de", "en"]) {
  test(`sorts like ICU does for ${locale}`, () => {
    const { compare } = new Intl.Collator(locale);
    for (const a of known) for (const b of known) assert.equal(compareLatin(a, b), compare(a, b), `${a} ${b}`);
    const next = numbers(7);
    const text = (letters: string[]) =>
      Array.from({ length: next.next().value % 6 }, () => letters[next.next().value % letters.length]).join("");
    for (let i = 0; i < 60_000; i++) {
      const letters = i % 2 ? known : [..."aAäÄsSß -"];
      const a = text(letters);
      const b = text(letters);
      assert.equal(compareLatin(a, b), compare(a, b), JSON.stringify([a, b]));
    }
  });
}

test("leaves what it does not know to ICU", () => {
  assert.equal(compareLatin("Café", "Cafe"), undefined);
  assert.equal(compareLatin("a\n", "a"), undefined);
});

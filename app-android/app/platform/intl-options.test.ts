import assert from "node:assert/strict";
import { test } from "node:test";

import { collatorPlan, dateSkeleton, numberPlan } from "./intl-options.ts";

test("fills in the fraction digits like Intl does", () => {
  const asked: Intl.NumberFormatOptions[] = [
    {},
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    { minimumFractionDigits: 2 },
    { minimumFractionDigits: 5 },
    { maximumFractionDigits: 1 },
    { style: "currency", currency: "EUR" },
    { style: "currency", currency: "EUR", maximumFractionDigits: 0 },
    { style: "currency", currency: "EUR", minimumFractionDigits: 3 },
    { style: "percent" },
    { style: "percent", minimumFractionDigits: 1 },
  ];
  for (const options of asked) {
    const real = new Intl.NumberFormat("de-DE", options).resolvedOptions();
    const { minimumFractionDigits, maximumFractionDigits } = numberPlan(options);
    assert.deepEqual(
      [minimumFractionDigits, maximumFractionDigits],
      [real.minimumFractionDigits, real.maximumFractionDigits],
      JSON.stringify(options),
    );
  }
});

test("refuses what it cannot translate instead of ignoring it", () => {
  assert.throws(() => numberPlan({ notation: "compact" }), /notation/);
  assert.throws(() => numberPlan({ style: "currency", currency: "USD" }), /USD/);
  assert.throws(() => numberPlan({ style: "unit", unit: "hour" }), /unit/);
  assert.throws(() => numberPlan({ minimumFractionDigits: 3, maximumFractionDigits: 2 }), RangeError);
  assert.throws(() => dateSkeleton({ dateStyle: "long" }), /dateStyle/);
  assert.throws(() => collatorPlan({ sensitivity: "case" }), /case/);
});

test("names the parts of a date, with the defaults of each method", () => {
  assert.equal(dateSkeleton(), "yMdjmmss");
  assert.equal(dateSkeleton({}, "date"), "yMd");
  assert.equal(dateSkeleton({}, "time"), "jmmss");
  assert.equal(dateSkeleton({ hour: "2-digit", minute: "2-digit" }, "time"), "jjmm");
  assert.equal(dateSkeleton({ weekday: "short", day: "2-digit", month: "short" }, "date"), "EEEMMMdd");
  assert.equal(dateSkeleton({ hour: "2-digit" }, "date"), "jjyMd");
  assert.equal(
    dateSkeleton({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }),
    "yMMddjjmm",
  );
});

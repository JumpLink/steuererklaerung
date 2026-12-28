/** The PDF files that `app/platform/pdf-sheet.ts` draws. */
import { describe, expect, it } from "@gjsify/unit";

import { pdfRenderingAvailable, renderSteuerblattPdf } from "../../packages/invoice-pdf/src/index.ts";
import { newSheet } from "../app/platform/pdf-sheet";
import { decode } from "../app/scan/pictures";
import { firstPage } from "./first-page";

/** The dark parts of the first page, in shares of its width and height. */
function darkPart(pdf: Uint8Array): { left: number; right: number; top: number; bottom: number } {
  const picture = firstPage(pdf, 800);
  if (!picture) throw new Error("Android cannot open the file");
  const { width, height, data } = decode(picture, 2000);
  const part = { left: 1, right: 0, top: 1, bottom: 0 };
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 128) continue;
    const [x, y] = [((i / 4) % width) / width, Math.floor(i / 4 / width) / height];
    part.left = Math.min(part.left, x);
    part.right = Math.max(part.right, x);
    part.top = Math.min(part.top, y);
    part.bottom = Math.max(part.bottom, y);
  }
  return part;
}

export default async () => {
  await describe("PDF files on the phone", async () => {
    await it("puts text where it belongs, also at the right edge", async () => {
      expect(pdfRenderingAvailable()).toBe(true);
      const sheet = newSheet(400, 400);
      sheet.text(100, 200, "1.234,56 €", { width: 200.4, align: "right" });
      sheet.endPage();
      const { left, right, top, bottom } = darkPart(sheet.finish());
      expect(left).toBeGreaterThan(0.5);
      expect(Math.abs(right - 0.75)).toBeLessThan(0.01);
      expect(top).toBeGreaterThan(0.5);
      expect(bottom).toBeLessThan(0.55);
    });

    await it("wraps long text and tells the height", async () => {
      const sheet = newSheet(400, 400);
      const text = "Eine Beschriftung, die nicht in eine Zeile passt";
      const [one, wrapped] = [sheet.measure(text), sheet.measure(text, { width: 100 })];
      expect(wrapped.height).toBeGreaterThan(one.height * 2);
      expect(sheet.measure("").height).toBe(sheet.measure("x").height);
      sheet.endPage();
      sheet.finish();
    });

    await it("turns the page of a long check sheet", async () => {
      const rows = Array.from({ length: 120 }, (_row, i) => ({ label: `Zeile ${i}`, value: "1,00 €" }));
      const sections = [{ heading: "Werte", rows }];
      const pdf = await renderSteuerblattPdf({ title: "Prüfblatt", subtitle: "", meta: [], sections, warnings: [], note: null });
      const pages = new TextDecoder("latin1").decode(pdf).match(/\/Type\s*\/Page\b/g);
      expect(pages?.length).toBe(3);
    });
  });
};

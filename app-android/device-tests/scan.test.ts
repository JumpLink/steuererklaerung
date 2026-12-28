/** The scan of a receipt on this phone: Android's pictures, the worker, and what goes back and forth. */
import { describe, expect, it } from "@gjsify/unit";

import type { FinishedPage, OpenedPhoto } from "../../app/src/frontends/desktop/scan/protocol.ts";
import type { Reply } from "../../app/src/frontends/desktop/worker/reply.ts";
import { WHOLE } from "../../packages/scan/src/corners.ts";
import { blank, type Pixels } from "../../packages/scan/src/pixels.ts";
import { hasCamera, photoFile, photoRequest } from "../app/scan/camera";
import { scanChannel } from "../app/scan/channel";
import { decode, encode } from "../app/scan/pictures";

/** A light sheet with lines on a dark table. */
function sheet(width: number, height: number): Pixels {
  const out = blank(width, height);
  for (let i = 0; i < width * height; i++) {
    const [x, y] = [(i % width) / width, Math.floor(i / width) / height];
    const paper = x > 0.2 && x < 0.8 && y > 0.175 && y < 0.825;
    const line = x > 0.28 && x < 0.72 && y > 0.25 && Math.floor(y * height) % 40 < 8;
    out.data.fill(paper ? (line ? 60 : 235) : 50 + (i % 9), i * 4, i * 4 + 3);
    out.data[i * 4 + 3] = 255;
  }
  return out;
}

function valueOf<T>(reply: Reply<T>): T {
  if (!reply.ok) throw new Error(reply.error.message);
  return reply.value;
}

const isJpeg = (file: Uint8Array): boolean => file[0] === 0xff && file[1] === 0xd8 && file.length > 1000;

export default async () => {
  await describe("scanning on a phone", async () => {
    await it("reads the picture it wrote, and makes it smaller", () => {
      const { jpeg } = encode(sheet(300, 400));
      expect(isJpeg(jpeg)).toBe(true);
      const { width, height, data } = decode(jpeg, 200);
      expect([width, height, data.length]).toStrictEqual([150, 200, 150 * 200 * 4]);
      const middle = (100 * 150 + 8) * 4;
      expect(data[middle] < 90).toBe(true);
      expect(() => decode(new Uint8Array([1, 2, 3]), 200)).toThrow();
    });

    await it("finds the paper in the worker and gives back the finished page", async () => {
      const { api, close } = scanChannel();
      try {
        const opened: OpenedPhoto = valueOf(await api.open("page-1", encode(sheet(600, 800)).jpeg));
        expect(isJpeg(opened.photo.jpeg)).toBe(true);
        const [first] = opened.corners ?? WHOLE;
        expect(Math.abs(first.x - 0.2) < 0.04 && Math.abs(first.y - 0.175) < 0.04).toBe(true);
        const edit = { corners: opened.corners ?? WHOLE, turn: 0, look: "grey" } as const;
        const page: FinishedPage = valueOf(await api.finish("page-1", edit));
        expect(isJpeg(page.jpeg)).toBe(true);
        expect(page.height > page.width).toBe(true);
        expect(typeof page.text).toBe("string");
      } finally {
        close();
      }
    });

    await it("can ask the camera app for a photo", () => {
      expect(typeof hasCamera()).toBe("boolean");
      const file = photoFile();
      const request = photoRequest(file);
      expect(String(request.getAction())).toBe("android.media.action.IMAGE_CAPTURE");
      const place = String(request.getExtras().get("output"));
      expect(place.startsWith("content://") && place.endsWith(file.getName())).toBe(true);
      file.delete();
    });

    await it("says what is wrong with a photo", async () => {
      const { api, close } = scanChannel();
      try {
        const reply = await api.open("page-1", new Uint8Array([1, 2, 3]));
        expect(reply.ok).toBe(false);
      } finally {
        close();
      }
    });
  });
};

/** The keys of this phone: sealed on disk, the same after a restart, useless when the file was changed. */
import { describe, expect, it } from "@gjsify/unit";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DeviceFiles } from "../../app/src/core/devices/files.ts";
import { deviceName } from "../../app/src/core/devices/manage.ts";

export default async () => {
  await describe("the device key on a phone", async () => {
    await it("is read again as it was, and its file holds no readable key", () => {
      const dir = mkdtempSync(join(tmpdir(), "keys-"));
      const files = new DeviceFiles(dir, undefined);
      const made = files.identity();
      expect(new DeviceFiles(dir, undefined).existingIdentity()).toStrictEqual(made);
      const stored = readFileSync(files.identityFile, "utf-8");
      expect(stored.includes("PRIVATE KEY")).toBe(false);
      expect(stored.includes(made.deviceId)).toBe(false);
      rmSync(dir, { recursive: true });
    });

    await it("refuses a file somebody changed, and makes no new key in its place", () => {
      const dir = mkdtempSync(join(tmpdir(), "keys-"));
      const files = new DeviceFiles(dir, undefined);
      files.identity();
      const stored = JSON.parse(readFileSync(files.identityFile, "utf-8")) as { content: string };
      const changed = JSON.stringify({ ...stored, content: `${stored.content[0] === "A" ? "B" : "A"}${stored.content.slice(1)}` });
      writeFileSync(files.identityFile, changed);
      expect(() => files.identity()).toThrow();
      expect(readFileSync(files.identityFile, "utf-8")).toBe(changed);
      rmSync(dir, { recursive: true });
    });

    await it("shows the others the name of the phone, not its host name", () => {
      expect(deviceName().length > 0).toBe(true);
      expect(deviceName()).not.toBe("localhost");
    });
  });
};

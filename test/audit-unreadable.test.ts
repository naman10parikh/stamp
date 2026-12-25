// A target folder that cannot be listed must be an error, not a report of five gaps.
// readdirSync is mocked, so the test also holds when it runs as root.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scanForGaps } from "../src/lib/control-mapper.js";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    readdirSync: () => {
      throw new Error("EACCES: permission denied");
    },
  };
});

it("rejects a target folder it cannot list", () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-audit-locked-"));
  try {
    expect(() => scanForGaps(dir, "soc2")).toThrow(/cannot read target path/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The gap scan must not walk a tree again through a link that points back into it. One link is
// enough to show it: the unfixed walk lists the same directory once per level. Two would hang.

import { mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { scanForGaps } from "../src/lib/control-mapper.js";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return { ...real, readdirSync: vi.fn(real.readdirSync) };
});

it("lists a directory once when it holds a link to itself", () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-audit-link-"));
  try {
    symlinkSync(".", join(dir, "self"), "dir");
    vi.mocked(readdirSync).mockClear();
    scanForGaps(dir, "soc2");
    expect(vi.mocked(readdirSync).mock.calls.length).toBe(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

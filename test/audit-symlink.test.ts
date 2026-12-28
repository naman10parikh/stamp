// The gap scan must not walk a tree again through a link that points back into it. One link is
// enough to show it: the unfixed walk lists the same directory once per level. Two would hang.

import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

it("lists each directory once when six directories link to each other", () => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-audit-links-"));
  const names = ["a", "b", "c", "d", "e", "f"];
  try {
    for (const from of names) {
      mkdirSync(join(dir, from));
      for (const to of names) if (to !== from) symlinkSync(join("..", to), join(dir, from, to), "dir");
    }
    vi.mocked(readdirSync).mockClear();
    scanForGaps(dir, "soc2");
    expect(vi.mocked(readdirSync).mock.calls.length).toBe(7);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["aaa", "zzz"])("still finds .github/workflows when .github is a link to %s", (target) => {
  const dir = mkdtempSync(join(tmpdir(), "stamp-audit-github-"));
  try {
    mkdirSync(join(dir, target, "workflows"), { recursive: true });
    writeFileSync(join(dir, target, "workflows", "release.yml"), "");
    symlinkSync(target, join(dir, ".github"), "dir");
    expect(scanForGaps(dir, "soc2").findings.map((f) => f.control)).not.toContain("CC8.1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

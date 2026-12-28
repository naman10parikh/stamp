// A question typed with normal punctuation must match the brain's text.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "brain-search.sh");
let root = "";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "stamp-brain-question-"));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "brain"));
  copyFileSync(SCRIPT, join(root, "scripts", "brain-search.sh"));
  writeFileSync(join(root, "brain", "A.md"), "Privacy notes\nThe DSAR clock is one month\n");
  writeFileSync(join(root, "brain", "B.md"), "Pick a vendor with care\n");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function search(query: string): string {
  return spawnSync("bash", [join(root, "scripts", "brain-search.sh"), query], { encoding: "utf8" }).stdout;
}

describe("brain-search with punctuation", () => {
  it("finds and cites the word before a question mark", () => {
    const out = search("DSAR?");
    expect(out).toContain("brain/A.md");
    expect(out).toContain("The DSAR clock is one month");
  });
  it("drops commas between words", () => {
    expect(search("vendor, DSAR")).toContain("Ranked 2 brain files");
  });
  it("looks for a word that starts with a dash, and never takes it as an option of grep", () => {
    expect(search("vendor DSAR -v")).toContain("Ranked 2 brain files");
    writeFileSync(join(root, "private.txt"), "DSAR\n"); // as an option, this word would open the file and match its lines
    expect(search(`-f${join(root, "private.txt")}`)).toContain("No brain results");
  });
});

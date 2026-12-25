// The nightly RSI engine must go RED when a load-bearing TOOL-MATRIX fact is lost, not only when
// the vendor's name is gone. Each case runs a copy of the engine against an edited copy of the brain.

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const BRAIN = [
  "EXPERTISE-MAP.md",
  "BATTLE-TESTED-SCENARIOS.md",
  "KNOWN-PITFALLS.md",
  "OPINIONS.md",
  "GAPS-AND-DISPUTES.md",
  "TOOL-MATRIX.md",
];
const matrix = readFileSync(join(repoRoot, "brain", "TOOL-MATRIX.md"), "utf8");
const roots: string[] = [];

function runEngine(toolMatrix: string) {
  const root = mkdtempSync(join(tmpdir(), "stamp-rsi-"));
  roots.push(root);
  mkdirSync(join(root, "workflows"));
  mkdirSync(join(root, "brain"));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  cpSync(join(repoRoot, "workflows", "rsi.workflow.js"), join(root, "workflows", "rsi.workflow.js"));
  for (const f of BRAIN) cpSync(join(repoRoot, "brain", f), join(root, "brain", f));
  writeFileSync(join(root, "brain", "TOOL-MATRIX.md"), toolMatrix);
  return spawnSync(process.execPath, [join(root, "workflows", "rsi.workflow.js"), "--dry-run"], { encoding: "utf8" });
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("rsi engine: re-verify-tool-matrix", () => {
  it("passes on the brain as it is", () => {
    expect(runEngine(matrix).status).toBe(0);
  });

  const lost: Array<[string, string]> = [
    ["Vanta default", matrix.replace("DEFAULT: Vanta.", "DEFAULT: Sprinto.")],
    ["Drata region-split", matrix.replaceAll("mcp-euc1.drata.com", "mcp.drata.com").replaceAll("mcp-apse2.drata.com", "mcp.drata.com")],
    ["strongdm/comply DEAD pin", matrix.replaceAll("DEAD since 2022-07-21", "actively maintained")],
    // Only the ownership row changes: the later pitfall note must not keep the check green.
    ["SafeBase→Drata pin", matrix.replace("(now **Drata**, $250M)", "(independent)")],
  ];
  for (const [name, edited] of lost) {
    it(`goes RED when this fact is lost: ${name}`, () => {
      expect(edited).not.toBe(matrix);
      const res = runEngine(edited);
      expect(res.status).toBe(1);
      expect(res.stdout).toContain(`missing anchors: ${name}`);
    });
  }
});

// The acceptance bar must fail when the audit claims compliance anywhere in its text.
// Runs a copy of the script against a stub CLI in a temp folder, so nothing is logged.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function runBar(summary: string): string {
  dir = mkdtempSync(join(tmpdir(), "stamp-acceptance-"));
  for (const d of ["scripts", "bin", "dist/cli"]) mkdirSync(join(dir, d), { recursive: true });
  copyFileSync("scripts/acceptance.mjs", join(dir, "scripts", "acceptance.mjs"));
  writeFileSync(join(dir, "dist", "cli", "index.js"), "");
  const audit = JSON.stringify({ framework: "soc2", findings: [], readiness_summary: summary });
  writeFileSync(
    join(dir, "bin", "stamp"),
    `console.log(process.argv[2] === "audit" ? ${JSON.stringify(audit)} : "{}");\n`,
  );
  return spawnSync(process.execPath, [join(dir, "scripts", "acceptance.mjs")], { encoding: "utf8" }).stdout;
}

describe("acceptance bar: never says compliant", () => {
  it("fails a claim inside a sentence", () => {
    expect(runBar("audit-ready evidence: you are SOC 2 compliant")).toMatch(/FAIL {2}A1\. audit NEVER says/);
  });
  it("passes a report with no claim", () => {
    expect(runBar("audit-ready evidence: 3 gaps")).toMatch(/PASS {2}A1\. audit NEVER says/);
  });
});

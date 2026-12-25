// runs-view must honour --since=<ts> and stop on an argument it does not know.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "runs-view.mjs");
let root = "";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "stamp-runs-args-"));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "logs"));
  copyFileSync(SCRIPT, join(root, "scripts", "runs-view.mjs"));
  const line = (ts: string) =>
    JSON.stringify({ ts, cmd: "audit", jtbd: 1, model: "default", duration_ms: 1, outcome: "ok", human_owner: "tester" });
  writeFileSync(
    join(root, "logs", "runs.jsonl"),
    `${line("2026-12-01T00:00:00.000Z")}\n${line("2026-12-24T00:00:00.000Z")}\n`,
  );
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function view(...args: string[]) {
  return spawnSync(process.execPath, [join(root, "scripts", "runs-view.mjs"), ...args], { encoding: "utf8" });
}

describe("runs-view arguments", () => {
  it("applies --since=<ts> the same way as --since <ts>", () => {
    const joined = view("--since=2026-12-20T00:00:00Z", "--json");
    expect((JSON.parse(joined.stdout) as { total: number }).total).toBe(1);
    expect(joined.stdout).toBe(view("--since", "2026-12-20T00:00:00Z", "--json").stdout);
  });
  it("fails on an unknown argument instead of counting everything", () => {
    const r = view("--snce", "2026-12-20T00:00:00Z", "--json");
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("unknown argument");
  });
});

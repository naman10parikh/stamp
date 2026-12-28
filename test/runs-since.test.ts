// `stamp runs --since` must compare instants. The trail is in UTC; the caller's time may not be.
// The log is mocked, so the test never reads or writes the tracked logs/runs.jsonl.

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildProgram } from "../src/cli/index.js";
import { aggregateRuns } from "../src/lib/runlog.js";

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const line = (ts: string) =>
    JSON.stringify({ ts, cmd: "audit", jtbd: 1, model: "default", duration_ms: 1, outcome: "ok", human_owner: "tester" });
  const trail = [line("2026-12-25T12:00:00.000Z"), line("2026-12-25T19:00:00.000Z")].join("\n") + "\n";
  return { ...real, existsSync: () => true, readFileSync: () => trail };
});

describe("aggregateRuns: --since", () => {
  it("honours a zone offset (10:00-08:00 is 18:00 UTC)", () => {
    expect(aggregateRuns("2026-12-25T10:00:00-08:00").total).toBe(1);
  });

  it("still accepts a plain date and no filter", () => {
    expect(aggregateRuns("2026-12-25").total).toBe(2);
    expect(aggregateRuns().total).toBe(2);
  });

  it("reads a clock time with no zone as UTC, wherever it runs", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    try {
      expect(aggregateRuns("2026-12-25T15:00:00").total).toBe(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects a time it cannot read instead of reporting zero runs", () => {
    expect(() => aggregateRuns("yesterday")).toThrow(/ISO timestamp/);
  });
});

describe("scripts/runs-view.mjs --since", () => {
  it("counts a run inside a window given with a zone offset", () => {
    // A copy in a temp folder, run as its own process, so it reads its own small log.
    const dir = mkdtempSync(join(tmpdir(), "stamp-runs-"));
    try {
      mkdirSync(join(dir, "scripts"));
      mkdirSync(join(dir, "logs"));
      copyFileSync("scripts/runs-view.mjs", join(dir, "scripts", "runs-view.mjs"));
      const rec = { ts: "2026-01-01T05:00:00.000Z", cmd: "audit", outcome: "ok", human_owner: "sample" };
      writeFileSync(join(dir, "logs", "runs.jsonl"), JSON.stringify(rec) + "\n");
      const args = [join(dir, "scripts", "runs-view.mjs"), "--json", "--since", "2026-01-01T10:00:00+05:30"];
      const res = spawnSync(process.execPath, args, { encoding: "utf8" });
      expect((JSON.parse(res.stdout) as { total: number }).total).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Runs at 12:00 and 19:00 UTC. A time with no zone is UTC, whatever the machine's own zone is.
const CASES: [string, number][] = [
  ["2026-12-25T10:00:00-08:00", 1],
  ["2026-12-25T13:00:00", 1],
  ["2026-12-25", 2],
];

describe("stamp runs and scripts/runs-view.mjs give the same --since total", () => {
  it.each(CASES)("stamp runs --since %s", async (since, total) => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    let out = "";
    const write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      out += String(chunk);
      return true;
    });
    try {
      await buildProgram().parseAsync(["node", "stamp", "runs", "--since", since, "--json"]);
    } finally {
      write.mockRestore();
      vi.unstubAllEnvs();
    }
    expect((JSON.parse(out) as { total: number }).total).toBe(total);
  });

  // Read as 2001 ("Dec 25", "week 5") or as local midnight ("2026-1-5") before.
  it.each(["Dec 25", "week 5", "2026-1-5"])("both refuse --since %j, which is no ISO timestamp", async (since) => {
    const run = buildProgram().parseAsync(["node", "stamp", "runs", "--since", since, "--json"]);
    await expect(run).rejects.toThrow(/ISO timestamp/);
    const res = spawnSync(process.execPath, ["scripts/runs-view.mjs", "--json", "--since", since], { encoding: "utf8" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("ISO timestamp");
  });

  it.each(CASES)("runs-view --since %s", (since, total) => {
    const dir = mkdtempSync(join(tmpdir(), "stamp-runs-"));
    try {
      mkdirSync(join(dir, "scripts"));
      mkdirSync(join(dir, "logs"));
      const script = join(dir, "scripts", "runs-view.mjs");
      copyFileSync("scripts/runs-view.mjs", script);
      const recs = ["2026-12-25T12:00:00.000Z", "2026-12-25T19:00:00.000Z"].map((ts) =>
        JSON.stringify({ ts, cmd: "audit", outcome: "ok", human_owner: "tester" }),
      );
      writeFileSync(join(dir, "logs", "runs.jsonl"), recs.join("\n") + "\n");
      const res = spawnSync(process.execPath, [script, "--json", "--since", since], {
        encoding: "utf8",
        env: { ...process.env, TZ: "America/Los_Angeles" },
      });
      expect((JSON.parse(res.stdout) as { total: number }).total).toBe(total);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

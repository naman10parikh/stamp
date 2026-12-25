// `stamp dsar` must refuse an unknown --type, never answer it with an access plan.

import { afterEach, describe, expect, it, vi } from "vitest";

// Keep the tracked run log untouched.
vi.mock("../src/lib/runlog.js", () => ({
  withRunLog: async (_cmd: string, _jtbd: number, fn: () => unknown) => fn(),
  aggregateRuns: vi.fn(),
}));

import { buildProgram } from "../src/cli/index.js";

afterEach(() => vi.restoreAllMocks());

async function dsar(...args: string[]): Promise<{ type: string }> {
  let out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  await buildProgram().parseAsync(["node", "stamp", "dsar", ...args, "--json"]);
  return JSON.parse(out) as { type: string };
}

describe("stamp dsar --type", () => {
  it("rejects an unknown type", async () => {
    await expect(dsar("--type", "deletion")).rejects.toThrow(/--type must be one of access \| erasure/);
  });
  it("still plans erasure, and access by default", async () => {
    expect((await dsar("--type", "erasure")).type).toBe("erasure");
    vi.restoreAllMocks();
    expect((await dsar()).type).toBe("access");
  });
});

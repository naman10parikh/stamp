// `stamp sso-plan --acv` must refuse an empty or zero value, never plan it as a $0 deal.

import { afterEach, describe, expect, it, vi } from "vitest";

// Keep the tracked run log untouched.
vi.mock("../src/lib/runlog.js", () => ({
  withRunLog: async (_cmd: string, _jtbd: number, fn: () => unknown) => fn(),
  aggregateRuns: vi.fn(),
}));

import { buildProgram } from "../src/cli/index.js";

afterEach(() => vi.restoreAllMocks());

async function ssoPlan(acv: string): Promise<{ acv: number | null }> {
  let out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    out += String(chunk);
    return true;
  });
  await buildProgram().parseAsync(["node", "stamp", "sso-plan", "--acv", acv, "--json"]);
  return JSON.parse(out) as { acv: number | null };
}

describe("stamp sso-plan --acv", () => {
  // "00,000" is what a shell passes on for "$300,000" in double quotes. The last three are European prices:
  // two were read as $300, and "300,00" as $30,000.
  it.each(["", "00,000", "300.000,00", "300.000", "300,00"])("rejects %j", async (acv) => {
    await expect(ssoPlan(acv)).rejects.toThrow(/--acv must be a number above 0/);
  });
  it("still reads a price with a dollar sign and commas", async () => {
    expect((await ssoPlan("$300,000")).acv).toBe(300_000);
  });
});

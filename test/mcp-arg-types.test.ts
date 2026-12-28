// An argument of the wrong type must be an error. Dropping it answers a different question: a
// $300k deal sent as text came back as "no ACV given". Runs the server from src, in memory.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { buildServer } from "../src/mcp/server.js";

async function call(name: string, args: Record<string, unknown>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = buildServer();
  const client = new Client({ name: "test", version: "0.0.0" });
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    return await client.callTool({ name, arguments: args });
  } finally {
    await client.close();
  }
}

describe("stamp-mcp: argument types", () => {
  it("returns an error for a wrong-typed argument, never an answer without it", async () => {
    expect((await call("stamp_sso_plan", { acv: "300000" })).isError).toBe(true);
    expect((await call("stamp_access_review", { scim: "true" })).isError).toBe(true);
  });

  it("returns an error for a deal value of 0 or less, as the command line does", async () => {
    for (const acv of [0, -300_000]) expect((await call("stamp_sso_plan", { acv })).isError).toBe(true);
  });

  it("returns an error for an option it does not list, never the answer to another one", async () => {
    expect((await call("stamp_audit_log", { mode: "Check", path: "x" })).isError).toBe(true);
    expect((await call("stamp_residency", { mode: "CHECK", path: "x" })).isError).toBe(true);
    expect((await call("stamp_access_review", { scope: "agent" })).isError).toBe(true);
    expect((await call("stamp_audit_log", {})).isError).toBeFalsy();
  });

  it("still accepts the right type, a missing value and null", async () => {
    const plan = await call("stamp_sso_plan", { acv: 300000 });
    expect(plan.isError).toBeFalsy();
    // The no-ACV answer also says "build now", so look for the figure itself.
    expect(JSON.stringify(plan.content)).toContain("this deal is $300,000");
    const review = await call("stamp_access_review", { scim: true });
    expect(JSON.stringify(review.content)).toContain("scim_reconciliation");
    for (const args of [{}, { acv: null }]) {
      const none = await call("stamp_sso_plan", args);
      expect(none.isError).toBeFalsy();
      expect(JSON.stringify(none.content)).toContain("no ACV given");
    }
  });
});

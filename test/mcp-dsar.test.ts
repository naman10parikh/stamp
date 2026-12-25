// stamp_dsar must refuse a request type it does not know. Answering an erasure request with an
// access plan drops the exemptions a person has to weigh. Runs the server from src, in memory.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { buildServer } from "../src/mcp/server.js";

async function callDsar(args: Record<string, unknown>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const server = buildServer();
  const client = new Client({ name: "test", version: "0.0.0" });
  await server.connect(serverSide);
  await client.connect(clientSide);
  try {
    return await client.callTool({ name: "stamp_dsar", arguments: args });
  } finally {
    await client.close();
  }
}

describe("stamp_dsar: request type", () => {
  it("returns an error for an unknown or missing type, never an access plan", async () => {
    for (const args of [{ type: "deletion" }, { type: "Erasure" }, {}]) {
      expect((await callDsar(args)).isError).toBe(true);
    }
  });

  it("still plans an erasure with its exemptions", async () => {
    const res = await callDsar({ type: "erasure" });
    expect(res.isError).toBeFalsy();
    expect(JSON.stringify(res.content)).toContain("exemptions");
  });
});

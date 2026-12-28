// The cockpit must offer and pass through exactly the frameworks `stamp audit` accepts.
// Runs a copy of the server against a stub CLI in a temp folder: no build, no run log.

import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let dir = "";
let base = "";
let server: ChildProcess;

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "stamp-cockpit-"));
  for (const d of ["cockpit", "bin", "dist/cli"]) mkdirSync(join(dir, d), { recursive: true });
  copyFileSync("cockpit/server.mjs", join(dir, "cockpit", "server.mjs"));
  writeFileSync(join(dir, "dist", "cli", "index.js"), "");
  writeFileSync(join(dir, "bin", "stamp"), "console.log(JSON.stringify({ args: process.argv.slice(2) }));\n");
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [join(dir, "cockpit", "server.mjs")], {
    env: { ...process.env, STAMP_COCKPIT_PORT: String(port) },
  });
  await new Promise<void>((resolve, reject) => {
    server.stdout?.once("data", () => resolve());
    server.once("exit", () => reject(new Error("cockpit exited before it was ready")));
  });
});

afterAll(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

const ask = (fw: string) => fetch(`${base}/api/ask?verb=audit&framework=${fw}`);

describe("cockpit audit frameworks", () => {
  it("offers only what the CLI accepts", () => {
    const app = readFileSync("cockpit/app.js", "utf8");
    const select = app.split('id="ask-framework"')[1]?.split("</select>")[0] ?? "";
    expect([...select.matchAll(/value="([^"]+)"/g)].map((m) => m[1])).toEqual(["soc2", "iso27001", "hipaa"]);
  });
  it("passes each supported framework to the CLI", async () => {
    for (const fw of ["soc2", "iso27001", "hipaa"]) {
      const { result } = (await (await ask(fw)).json()) as { result: { args: string[] } };
      expect(result.args.join(" ")).toContain(`--framework ${fw}`);
    }
  });
  it("passes a deal value with cents to the CLI instead of dropping it", async () => {
    const res = await fetch(`${base}/api/ask?verb=sso-plan&acv=250000.50`);
    const { result } = (await res.json()) as { result: { args: string[] } };
    expect(result.args.join(" ")).toContain("--acv 250000.50");
  });
  it("refuses an unsupported framework instead of answering with another", async () => {
    expect((await ask("gdpr")).status).toBe(400);
  });
});

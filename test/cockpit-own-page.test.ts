// The cockpit answers its own page, curl and scripts, never another website. Text in its data is shown, never run.
// Runs a copy of the server against a stub CLI in a temp folder: no build, no run log.

import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, runInContext } from "node:vm";
import { afterAll, beforeAll, expect, it } from "vitest";

let dir = "";
let port = 0;
let server: ChildProcess;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "stamp-own-page-"));
  for (const d of ["cockpit", "bin", "dist/cli"]) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ["server.mjs", "index.html"]) copyFileSync(join("cockpit", f), join(dir, "cockpit", f));
  writeFileSync(join(dir, "dist", "cli", "index.js"), "");
  writeFileSync(join(dir, "bin", "stamp"), 'console.log(JSON.stringify("the CLI ran"));\n');
  port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as AddressInfo;
      probe.close(() => resolve(free));
    });
  });
  const env = { ...process.env, STAMP_COCKPIT_PORT: String(port) };
  server = spawn(process.execPath, [join(dir, "cockpit", "server.mjs")], { env });
  await new Promise<void>((resolve, reject) => {
    server.stdout?.once("data", () => resolve());
    server.once("exit", () => reject(new Error("cockpit exited before it was ready")));
  });
});

afterAll(() => {
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});

type Headers = Record<string, string>;
// Status and body of one request. It uses node:http because fetch sets the Host header itself.
function send(method: string, path: string, headers: Headers = {}): Promise<{ status?: number; text: string }> {
  return new Promise((resolve, reject) => {
    const options = { host: "127.0.0.1", port, method, path, headers: { host: "localhost:" + port, ...headers } };
    const req = request(options, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (d: string) => (text += d)).on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", reject).end();
  });
}

const DATA = "/api/brain";
const RUN = "/api/ask?verb=advise"; // starts the CLI, which also writes a line to the run log
const CROSS = { "sec-fetch-site": "cross-site" };

it("answers its own page, curl and scripts, and opens from a link on another site", async () => {
  const own = { origin: "http://localhost:" + port, "sec-fetch-site": "same-origin" };
  expect((await send("GET", DATA)).status).toBe(200);
  expect((await send("GET", RUN, own)).text).toContain("the CLI ran");
  expect((await send("GET", DATA, { host: "127.0.0.1:" + port, "sec-fetch-site": "none" })).status).toBe(200);
  expect((await send("GET", "/", CROSS)).status).toBe(200);
  expect((await send("POST", RUN, own)).status).toBe(405);
});

it("refuses every other website, and runs nothing for it", async () => {
  // A name of its own that points at this machine, then calls from its own page.
  const names = ["evil.example", "localhost.evil.example", "127.0.0.1.evil.example", "evil-localhost", "127-0-0-1", "localhost:1.evil.example"];
  const foreign: [string, string, Headers][] = [
    ...names.flatMap((host): [string, string, Headers][] => [["GET", "/", { host }], ["GET", DATA, { host }]]),
    ["GET", RUN, CROSS],
    ["GET", "/x/.." + RUN, CROSS],
    ["GET", "//x" + RUN, CROSS],
    ["GET", RUN, { origin: "https://evil.example" }],
    ["GET", RUN, { origin: "null" }],
    ["GET", RUN, { origin: "http://localhost:1" }], // another server on this machine
    ["GET", RUN, { "sec-fetch-site": "same-site" }],
    ["POST", "/", { origin: "https://evil.example" }],
  ];
  for (const [method, path, headers] of foreign) {
    const { status, text } = await send(method, path, headers);
    expect([status, text.includes("the CLI ran")], method + " " + path + " " + JSON.stringify(headers)).toEqual([403, false]);
  }
});

let seed = 20261228;
const rnd = (n: number): number => { // mulberry32: a whole number from 0 up to n, without n
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};
const PIECES = ["<img src=x onerror=a>", "</td>", "<", ">", '"', "'", "&", "&lt;", "&#39;", "\\", "');a()//", "</script>"]
  .concat(["\n", "\u{2028}", "日本", "Ωμέγα", "🔥", " ", ".", "T", "$&"]);

it("the page shows text as text wherever it writes it, for 1,000 generated texts", async () => {
  let [text, verb, written]: [string, string, string[]] = ["", "", []];
  let reply: object = {};
  const element = (sel: string) => ({
    value: sel === "#ask-verb" ? verb : text,
    classList: { add() {}, remove() {}, toggle() {} },
    firstChild: { classList: { add() {} } },
    addEventListener() {},
    appendChild() {},
    set innerHTML(html: string) { written.push(sel + html); },
  });
  const page = createContext({
    document: { querySelector: element, querySelectorAll: () => [], createElement: element },
    fetch: async () => ({ ok: !("error" in reply), status: 200, json: async () => reply }),
  }) as { esc: (s: string) => string } & Record<string, (name?: string) => Promise<void>>;
  runInContext(readFileSync("cockpit/app.js", "utf8"), page);
  // Every field of a reply is the same text t: a reply with rows, one with none, and an error.
  const replies = (t: string): object[] => [
    {
      files: [{ name: t, title: t }], markdown: t, hits: [{ file: t, score: t, cite: t }],
      summary: { total: t, ok: t, error: t, unattributed: t },
      recent: [{ ts: t, cmd: t, jtbd: t, model: t, duration_ms: t, outcome: t, human_owner: t }],
      gate: t, pass: t, fail: t, exit_code: t, l1: [{ name: t }], l2: [{ id: t, f1: t }], l3_note: t,
      golden: { total: t, ci_blocking: t, threshold: t },
      result: {
        framework: t, target: t, controls_checked: t, readiness_summary: t, disclaimer: t, trigger_decision: t, badge_handoff: t,
        findings: [{ severity: t, control: t, evidence_gap: t, fix: t, brain_cite: t }], boundary_note: t, sso_tax_stance: t,
        buyer_readiness_checklist: [t], workos_wiring_plan: [t], deprovisioning_proof_spec: [t],
        on: t, recommendation: t, honest_cost: t, caveat: t, brain_cite: t,
      },
    },
    { files: [], hits: [], recent: [] },
    { error: t },
  ];
  const marks = (html: string) => html.replace(/[^<>"']/g, "");
  const shown = async (t: string) => {
    [text, written] = [t, []];
    for (reply of replies(t)) {
      for (const view of ["loadBrain", "openBrainFile", "runBrainSearch", "loadRuns", "loadEvals"]) await page[view]?.(t);
      for (verb of ["audit", "sso-plan", "advise"]) await page.ask?.();
    }
    return written.map(marks);
  };
  const names: Headers = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  const read = (html: string) => html.replace(/&(?:amp|lt|gt|quot|#39);/g, (name) => names[name] ?? "");
  await shown("a"); // the page's own start is over after this
  const plain = await shown("a");
  for (let i = 0; i < 1000; i++) {
    const t = "a" + Array.from({ length: rnd(9) }, () => PIECES[rnd(PIECES.length)]).join("");
    expect([await shown(t), read(page.esc(t))], "broken by " + JSON.stringify(t)).toEqual([plain, t]);
  }
}, 20_000);

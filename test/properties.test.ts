// Four rules that must always hold, each tried on 1,000 made-up inputs or more. The seed is fixed, so a
// failure repeats, and it prints the input that broke the rule.

import { createContext, runInContext } from "node:vm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, expect, it, vi } from "vitest";
import { buildProgram } from "../src/cli/index.js";
import { scanForGaps } from "../src/lib/control-mapper.js";
import { buildServer } from "../src/mcp/server.js";

// The scanned trees live in memory: a folder has kids, a file has text, a link has a target.
interface Entry { kids?: string[]; text?: Buffer; to?: string }
const mem = vi.hoisted(() => ({ tree: new Map<string, Entry>(), reads: 0 }));
vi.mock("node:fs", () => {
  const real = (p: string) => p.split("/").slice(1).reduce((dir, name) => mem.tree.get(`${dir}/${name}`)?.to ?? `${dir}/${name}`, "");
  const at = (p: string): Entry => mem.tree.get(real(p)) ?? {};
  return {
    realpathSync: real,
    existsSync: (p: string) => mem.tree.has(real(p)),
    statSync: (p: string) => ({ isDirectory: () => !!at(p).kids, isFile: () => !!at(p).text, size: at(p).text?.length }),
    readFileSync: (p: string, enc?: BufferEncoding) => (enc ? at(p).text?.toString(enc) : at(p).text),
    readdirSync(p: string) {
      if (++mem.reads > 99) throw new Error("stop"); // a walk without end fails the rule instead of hanging here
      return at(p).kids;
    },
  };
});
vi.mock("../src/lib/runlog.js", () => ({ withRunLog: async (_c: string, _j: number, fn: () => unknown) => fn(), aggregateRuns: vi.fn() })); // keeps the tracked run log untouched

let seed = 0;
beforeEach(() => void (seed = 20261227));
const rnd = (n: number): number => { // mulberry32: a whole number from 0 up to n, without n
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
};
const pick = <T>(xs: readonly T[]): T => xs[rnd(xs.length)] as T;
const letters = (n: number, from: string) => Array.from({ length: n }, () => from[rnd(from.length)]).join("");
const show = (input: unknown) => `broken by ${JSON.stringify(input).slice(0, 400)}`;

interface Plan { acv: number; trigger_decision: string }
it("sso-plan judges and prints the deal value it was given, or refuses it", async () => {
  const judged = (p: Plan, n: number) => p.acv === n && p.trigger_decision.startsWith(n >= 200_000 ? "build now" : "defer") &&
    Number(/(?:deal is|at) \$([\d,.]*\d)/.exec(p.trigger_decision)?.[1]?.replace(/,/g, "")) === n;
  let out = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out = String(chunk)), true));
  const program = buildProgram();
  const cli = (acv: string) => program.parseAsync(["node", "stamp", "sso-plan", `--acv=${acv}`, "--json"]).then(() => JSON.parse(out) as Plan, () => null);
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([buildServer().connect(far), client.connect(near)]);
  for (let i = 0; i < 340; i++) { // three inputs a turn
    const n = pick([0, 5, 1000, 199_999, 200_000, 300_000, rnd(10 ** (1 + rnd(9)))]);
    const by = (mark: string) => String(n).replace(/\B(?=(\d{3})+$)/g, mark);
    const plain = pick([`${n}`, `$${by(",")}`, `$${by(",")}.00`, ` ${n}.0 `]); // must be read
    const read = await cli(plain);
    expect(n > 0 ? read && judged(read, n) : read === null, show(plain)).toBe(true);
    // European, cut off, pasted twice, not a price: read as n or refused, never as another amount.
    const other = pick([by("."), `${by(".")},00`, `${n},00`, `€ ${by(" ")}`, by("_"), `${n}k`, `-${n}`, "", "🔥", "３００", "NaN", "9".repeat(400),
      ...(n < 1000 ? [] : [by(",").slice(0, -1), by(",").slice(0, -2), by(",") + by(",")])]);
    const guess = await cli(other);
    expect(guess === null || (n > 0 && judged(guess, n)), show(other)).toBe(true);
    // The MCP server takes a number. Anything that is not a number above 0 is an error there too.
    const sent = pick<unknown>([n, -n, n + rnd(100) / 100, 200_000 - 10 ** -rnd(9), n * 1e18, NaN, Infinity, String(n), [n], true]);
    const { isError, content } = await client.callTool({ name: "stamp_sso_plan", arguments: { acv: sent } });
    const amount = typeof sent === "number" && sent > 0 && sent < Infinity;
    expect(amount ? !isError && judged(JSON.parse((content as { text: string }[])[0]?.text ?? "") as Plan, sent) : isError, `MCP ${show(String(sent))}`).toBe(true);
  }
});

it("a gap scan finds an evidence word wherever it sits, and reads each folder once", () => {
  const words = { "audit-log": "CC7.2", hash_chain: "CC7.2", "access-review": "CC6.3", codeowners: "CC8.1", pull_request: "CC8.1", rbac: "CC6.1", winston: "CC7.1" };
  const noise = () => pick(["", " ", "\n", "日本語", "🔥", "Ωμέγα ", "\0", "7".repeat(rnd(900))]);
  const marked = (s: string) => Buffer.from(`\u{feff}${s}`, "utf16le");
  const encodings = [(s: string) => Buffer.from(s), (s: string) => Buffer.from(`\u{feff}${s}`), marked, (s: string) => marked(s).swap16()];
  for (let i = 0; i < 1000; i++) {
    const [word, control] = pick(Object.entries(words));
    const cut = rnd(5) === 0; // a word cut short is no evidence
    const typed = [...word.slice(0, cut ? -1 : undefined)].map((c) => (rnd(2) ? c.toUpperCase() : c)).join("");
    const inName = rnd(3) === 0;
    const name = inName ? typed + pick(["", ".py", ".md"]) : pick(["a.js", "a.ts", "a.json", "a.yaml", "a.yml", "A.MD", "a.sql", "a.toml", "prod.env"]);
    const size = rnd(40) ? 0 : 256 * 1024 + rnd(2); // contents are read up to 256 KB, and not one byte more
    const text = size ? Buffer.from(typed.padEnd(size)) : pick(encodings)(`${noise()}${inName ? "" : typed}${noise()}`);
    // Up to seven folders, each linking to about half of the others. Every third one is outside the app.
    const homes = Array.from({ length: 1 + rnd(7) }, (_, f) => (f === 0 ? "/app" : f % 3 ? `/app/d${f}` : `/out${f}`));
    mem.tree = new Map(homes.map((home) => [home, { kids: home === "/app" ? homes.filter((h) => /^.app./.test(h)).map((h) => h.slice(5)) : [] }]));
    const put = (home: string, kid: string, entry: Entry) => void (mem.tree.get(home)?.kids?.push(kid), mem.tree.set(`${home}/${kid}`, entry));
    for (const from of homes) homes.forEach((to, f) => (from === "/app" && to.startsWith("/out")) || rnd(2) ? put(from, `l${f}`, { to }) : undefined);
    put(pick(homes), name, { text });
    mem.reads = 0;
    const gaps = scanForGaps("/app").findings.map((f) => f.control).sort();
    const input = show({ typed, name, bytes: text.length, start: text.subarray(0, 9).toString("hex"), tree: [...mem.tree.keys()] });
    expect(gaps, input).toEqual(["CC6.1", "CC6.3", "CC7.1", "CC7.2", "CC8.1"].filter((c) => cut || (!inName && size > 256 * 1024) || c !== control));
    expect(mem.reads, `folders read, ${input}`).toBe(homes.length);
  }
});

it("an ordinary word never closes a gap, and the evidence beside it still does", () => {
  const ordinary = ["author", "authors", "Authored by", "co-author", "authorName", "author_id", "AUTHOR", "authoring", "authoritative", "authentic", "inauthentic", "authenticity",
    "obsession", "possessions", "Siemens", "pinot", "Filipino", "blogger", "blogging", "vlogger", "flogging", "biometrics", "econometrics", "telescopes", "microscopes", "hotel", "guard",
    // a package, names, other languages and code: each holds an evidence word inside a word, or across two parts of one
    "class-variance-authority", "authorid", "AUTHORNAME", "Gautham", "Gauthier", "paperback", "quarterback", "siempre", "samling", "spinoff", "endoscopes", "headerBackTitle", "androidConfig",
    "voidCallback", "avoidCollisions", "changeLogo", "geometricShape", "isIEMobile", "mapInOrder", "&uarr;", "Permission is hereby granted", "sha512-ab9+uaR7xq0+AUTH+rBac+oidc+siem=="];
  const evidence = { "CC6.1": ["authOrigin", "nextauth", "OAuth", "authorize", "Authorization", "AUTHORIZED", "authenticate", "authentication", "withAuth", "session", "userSession", "scopes", "hasAuthority", "unauthorized", "authtoken", "WorkOSClient", "oidcClient"],
    "CC6.3": ["access-review", "UAR"], "CC7.1": ["logger", "syslogger", "logging", "metrics", "pino", "pinoHttp"], "CC7.2": ["siem", "SIEM_URL", "otel", "OTelExporter", "audit_log"], "CC8.1": ["codeowners", "changelogs"] };
  for (let i = 0; i < 1000; i++) {
    const real = Object.entries(evidence).filter(() => rnd(4) === 0);
    const words = [...Array.from({ length: rnd(6) }, () => pick(ordinary)), ...real.map(([, w]) => pick(w))].sort(() => rnd(3) - 1);
    const inName = rnd(3) === 0; // the names of files, or the text of one
    const names = inName ? words.map((w, n) => `${n}-${w}.md`) : ["package.json"];
    mem.tree = new Map<string, Entry>([["/app", { kids: names }]]);
    names.forEach((name) => mem.tree.set(`/app/${name}`, { text: Buffer.from(inName ? "" : words.join(pick([" ", '", "', "\n", ": "]))) }));
    mem.reads = 0;
    const framework = pick(["soc2", "iso27001", "hipaa", "HIPAA"]);
    const report = scanForGaps("/app", framework);
    const closed = real.map(([control]) => control);
    expect(report.findings.map((f) => f.control).sort(), show(words)).toEqual(Object.keys(evidence).filter((c) => !closed.includes(c)));
    expect(report.readiness_summary.includes("SOC 2 checks ran"), framework).toBe(framework !== "soc2");
  }
});

it("the write-time guard refuses any text that holds a live key", async () => {
  const disk = await vi.importActual<typeof import("node:fs")>("node:fs");
  const source = disk.readFileSync(".claude/hooks/compliance-lint.js", "utf8").replace(/^#!.*/, "").replace(/^import .*$/m, "");
  let sent = "";
  const hook = createContext({ readFileSync: () => sent, process: { stderr: { write() {} }, exit(code: number) { throw code; } } });
  const run = (js: string): unknown => { try { return runInContext(js, hook); } catch (code) { return code; } };
  expect(run(source)).toBe(0);
  const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", all = upper + upper.toLowerCase();
  // The shapes CI calls a real secret, today's OpenAI and GitHub keys, and the secret half of an AWS key.
  const keys = [["sk-ant-api03-", 40, `${all}_-`], ["sk_live_", 24, all], ["AKIA", 16, upper], ["ghp_", 36, all], ["xoxb-", 40, all],
    ["sk-", 48, all], ["sk-proj-", 48, `${all}_-`], ["github_pat_", 60, all], ["AIza", 35, `${all}_-`], ["npm_", 36, all], ["whsec_", 32, all], ["sk-or-v1-", 64, "0123456789abcdef"], ["ASIA", 16, upper], ["AWS_SECRET_ACCESS_KEY=", 40, `${all}+/`]] as const;
  const side = () => pick(["", " ", "\n", "\t", "_", '"', "`", "=", "/", ".", "🔥", "日本", " never say this\n", " 7".repeat(rnd(900)) + " "]);
  for (let i = 0; i < 1000; i++) {
    const [start, length, from] = pick(keys), live = rnd(4) > 0;
    const s = side() + start + (live ? letters(length, from) : pick(["", "...", "<key>", "${KEY}"])) + side();
    const edit = { file_path: "a.md", old_string: "a", new_string: s };
    sent = pick([s, JSON.stringify({ tool_input: { content: s } }), JSON.stringify({ tool_input: edit }), JSON.stringify({ tool_input: { edits: [{ ...edit, new_string: "b" }, edit] } })]);
    expect(run("main()"), show(sent)).toBe(live ? 2 : 0);
  }
});

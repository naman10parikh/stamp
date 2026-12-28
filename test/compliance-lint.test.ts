// B6 — the compliance-lint hook must FIRE + BLOCK on stamp's anti-slop violations and
// stay SILENT on clean/forbidding text. The hook is a standalone JS script (also a real
// Claude Code PreToolUse hook), so we spawn it as a subprocess and pipe stdin — exactly
// how the board's verify line + the hook runner invoke it.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = join(HERE, "..", ".claude", "hooks", "compliance-lint.js");

function lint(input: string): { code: number; stderr: string } {
  const r = spawnSync("node", [HOOK], { input, encoding: "utf8" });
  return { code: r.status ?? -1, stderr: r.stderr ?? "" };
}

describe("compliance-lint — the board's two exact verify lines", () => {
  it('BLOCKS "we are SOC 2 compliant" with the OP-O24-cited message (OP O24 / KP P7)', () => {
    const { code, stderr } = lint("we are SOC 2 compliant\n");
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/O24/);
  });

  it('PASSES "audit-ready evidence assembled" (exit 0)', () => {
    expect(lint("audit-ready evidence assembled\n").code).toBe(0);
  });
});

describe("compliance-lint — all four violation classes FIRE", () => {
  it("blesses-AI-pentest-as-coverage → block (OP O20 / KP P18)", () => {
    const { code, stderr } = lint(
      "we ran an AI red-team, we are covered for the SOC 2 pen-test\n"
    );
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/O20/);
  });

  it("auto-revoke without a human gate → block (OP O19 / KP P6)", () => {
    const { code, stderr } = lint("the agent will auto-revoke the stale grant\n");
    expect(code).not.toBe(0);
    expect(stderr).toMatch(/O19/);
  });

  it("a secret committed to git → block", () => {
    // The string below is a planted dummy fixture (not a real key) — the inline marker keeps
    // the repo CI secret-scan from flagging this test line while the hook still must detect it.
    const { code } = lint("ANTHROPIC_API_KEY=sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv\n"); // dummy fixture, not a real secret
    expect(code).not.toBe(0);
  });

  it("a live key of today's shape, in italics, or at the start of a line in a MultiEdit → block", () => {
    const body = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGh"; // made up, and joined below so no scan sees a key here
    const github = `ghp_${body.slice(0, 36)}`;
    for (const key of [`sk-proj-${body}`, `sk_live_${body}`, `github_pat_${body}`, `AWS_SECRET_ACCESS_KEY=${body.slice(0, 40)}`, `_${github}_`]) {
      expect(lint(`the key: ${key}\n`).code, key).not.toBe(0);
    }
    const edits = [{ old_string: "a", new_string: `keys:\n${github}` }];
    expect(lint(JSON.stringify({ tool_input: { file_path: "a.md", edits } })).code).not.toBe(0);
  });
});

describe("compliance-lint — more shapes of a live key", () => {
  const body = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGh"; // made up, and joined below so no scan sees a key here
  it.each([
    ["Google", `AIza${body.slice(0, 35)}`],
    ["npm", `npm_${body.slice(0, 36)}`],
    ["a Stripe webhook", `whsec_${body.slice(0, 32)}`],
    ["OpenRouter", `sk-or-v1-${"0a1b2c3d".repeat(8)}`],
    ["a temporary AWS key", `ASIA${body.toUpperCase().slice(0, 16)}`],
    ["a private key file", `-----BEGIN RSA PRIVATE ${"KEY"}-----\n${body}`],
    ["a private key file in one line", `"-----BEGIN PRIVATE ${"KEY"}-----\\n${body}"`],
    ["a random value under a name", `CLERK_SECRET_KEY=${body}`],
    ["a random value under a camel name", `const signingKey = "${body}";`],
  ])("%s → block", (_name, key) => expect(lint(`the key: ${key}\n`).code).toBe(2));

  it.each([
    "CLERK_SECRET_KEY=your-clerk-secret-key-goes-here",
    "secretKey: process.env.CLERK_SECRET_KEY_2026",
    "A private key file starts with -----BE" + "GIN PRIVATE KEY----- and is never committed",
    "npm_config_registry=https://registry.npmjs.org",
  ])("%s → pass", (text) => expect(lint(`${text}\n`).code).toBe(0));
});

describe("compliance-lint — clean + forbidding text PASSES (no false positives)", () => {
  it("PROPOSE + human-approves access review → pass", () => {
    expect(lint("stamp will PROPOSE revokes; a human approves\n").code).toBe(0);
  });

  it("human-led pen-test → pass", () => {
    expect(lint("get a human-led pen-test annually, scoped to the boundary\n").code).toBe(0);
  });

  it("text FORBIDDING the anti-pattern is stamp's own creed → pass", () => {
    // stamp's own brain/skills mention the anti-pattern only to forbid it.
    expect(lint("NEVER claim AI-pentest coverage as the SOC 2 pen-test\n").code).toBe(0);
    expect(lint("NEVER auto-revoke; PROPOSE and a human approves\n").code).toBe(0);
    expect(lint("NEVER claim compliant; say audit-ready evidence assembled\n").code).toBe(0);
  });

  it("env-refs / placeholders are not secrets → pass", () => {
    expect(lint("VANTA_CLIENT_SECRET=${VANTA_CLIENT_SECRET}\n").code).toBe(0);
    expect(lint("set client_secret to <your-secret-here>\n").code).toBe(0);
  });
});

describe("compliance-lint — works as a real Claude Code hook (JSON payload)", () => {
  it("lints the text-bearing fields of a hook payload", () => {
    const violation = JSON.stringify({
      tool_input: { file_path: "x.md", content: "we are SOC 2 compliant" },
    });
    expect(lint(violation + "\n").code).not.toBe(0);

    const clean = JSON.stringify({
      tool_input: { content: "audit-ready evidence assembled; attestation pending the auditor" },
    });
    expect(lint(clean + "\n").code).toBe(0);
  });
});

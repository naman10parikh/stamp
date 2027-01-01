@AGENTS.md

# stamp: Claude Code notes

[AGENTS.md](AGENTS.md), imported above, is the one source of instructions for every coding agent. This file adds
only what Claude Code uses. Persona: `identity/SOUL.md`.

## MCP servers

- **`.mcp.json`** is safe for anyone who clones the repository: stamp's own server from GitHub through npx, and
  context7. No secrets, no local paths.
- **`.mcp.dev.json`** holds the maintainer's set: `stamp-local` (the built `dist/mcp/server.js`, so run
  `pnpm build` first), `github` (needs `GITHUB_PERSONAL_ACCESS_TOKEN`), `context7` and `obsidian` (reads `brain/`).
  Load it with `claude --mcp-config .mcp.dev.json`; add `--strict-mcp-config` to load
  only that set. stamp's server reads no credentials.

## Hooks

`.claude/settings.json` wires `.claude/hooks/compliance-lint.js` as a `PreToolUse` hook on `Write|Edit|MultiEdit`.
It exits 2, which blocks the edit, on a "we are compliant" claim before an auditor signs, an AI-only pen test
presented as the SOC 2 pen test, an access revoke with no human approval, or a secret in the text. stamp's own
prose that names these patterns in order to refuse them passes. The claim check is a word match: an edit whose old or new text holds "compliant" or "certified", with no refusing or hedging word such as "never" or "audit-ready", is blocked, even in a test. Reword it. Do not write the file through Bash to get past it. The plugin ships the same hook through
`hooks/hooks.json`. `package.json` sets `"type": "module"`, so every `.js` hook here must be an ES module.

The same settings file wires two general guards, `block-dangerous-commands.cjs` and `protect-secrets.cjs`. They are
CommonJS, so keep the `.cjs` ending.

## Sub-agents

- `.claude/agents/stamp-soc2-gap-auditor.md`: a gap scan of a repository against five SOC 2 controls, in a fresh
  context.
- `.claude/agents/stamp-dsar-handler.md`: a privacy request from intake to a routed reply that a person signs.

The other files in `.claude/` (two general agents, the skills, the rules and the two guards) are shared across the
Energy repositories; only the two above, `compliance-lint.js` and `settings.json` are stamp's own.

## Operating model

Do reversible work in this repository without asking. Stop for a person before anything that signs, attests or revokes
access, and before a push or merge to main. Commit your work on a branch. Test as a user: run the changed command
through `node bin/stamp`. Then meet the done bar under "Develop and test" in AGENTS.md.
The nightly RSI run is deterministic and costs nothing. Its Claude half is not built: setting `CLAUDE_CODE_OAUTH_TOKEN` only changes a log line in `workflows/rsi.workflow.js`.

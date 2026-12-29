// control-mapper — the SOC 2 gap-scan engine (EM JTBD-1; the acceptance-test half-1 core).
//
// stamp's judgment lives HERE, not in re-implementing a GRC platform's CRUD (OP O4).
// EM 1.3/1.4: the CC6.x (logical access) and CC7.x (monitoring) families are where the
// load-bearing evidence lives, and the controls auditors fail you on most are
// access reviews + audit logging + change management. So the scan maps a target tree
// against exactly those load-bearing controls and reports the GAPS — never a "compliant"
// verdict (OP O24). Static + deterministic: the same tree always yields the same report.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join } from "node:path";

export type Severity = "critical" | "high" | "medium" | "low";

export interface Finding {
  readonly control: string;
  readonly family: string;
  readonly severity: Severity;
  readonly evidence_gap: string;
  readonly fix: string;
  readonly brain_cite: string;
}

export interface GapReport {
  readonly framework: string;
  readonly target: string;
  readonly findings: Finding[];
  readonly controls_checked: number;
  readonly readiness_summary: string;
  readonly disclaimer: string;
}

/** A control we know how to gap-scan for, with a tree-evidence detector. */
interface ControlCheck {
  readonly control: string;
  readonly family: string;
  readonly severity: Severity;
  readonly evidence_gap: string;
  readonly fix: string;
  readonly brain_cite: string;
  /** Substrings whose presence (in a filename OR file content) counts as evidence. */
  readonly evidenceSignals: readonly string[];
}

// The load-bearing SOC 2 controls stamp gap-scans (EM 1.3/1.4 — CC6/CC7/CC8 first).
// Each detector is intentionally conservative: it looks for concrete artifacts an
// auditor would accept as evidence, and flags a GAP when none are present in the tree.
const SOC2_CHECKS: readonly ControlCheck[] = [
  {
    control: "CC7.2",
    family: "CC7 — System Monitoring",
    severity: "critical",
    evidence_gap:
      'no tamper-EVIDENT audit trail found ("we have logs" ≠ "we have an audit trail")',
    fix: "build an append-only, hash-chained + signed OTel-span audit trail (actor/target/before_hash/after_hash/trace_id), ≥1yr retention, real-time SIEM export — run `stamp audit-log --design`",
    brain_cite: "brain/EXPERTISE-MAP.md JTBD-4.1/4.3; brain/OPINIONS.md O8; brain/KNOWN-PITFALLS.md P8/P9",
    evidenceSignals: ["audit-log", "audit_log", "audit-trail", "hash_chain", "hash-chain", "before_hash", "otel", "opentelemetry", "tamper-evident", "siem"],
  },
  {
    control: "CC6.3",
    family: "CC6 — Logical & Physical Access",
    severity: "high",
    evidence_gap:
      "no access-review / least-privilege attestation artifact found (the control auditors flag MOST)",
    fix: "stand up a periodic User Access Review scoped to service accounts + API keys + AGENT identities (derive the inventory from badge token scopes); propose revokes, a human approves — run `stamp access-review --scope agents`",
    brain_cite: "brain/EXPERTISE-MAP.md JTBD-3.3/3.4; brain/OPINIONS.md O17/O19; brain/BATTLE-TESTED-SCENARIOS.md S7",
    evidenceSignals: ["access-review", "access_review", "uar", "least-privilege", "least_privilege", "attestation", "rbac-review"],
  },
  {
    control: "CC8.1",
    family: "CC8 — Change Management",
    severity: "medium",
    evidence_gap:
      "no change-management evidence found (PR review / CI gate / approval records) — incl. for AI threshold-promotions (CC8)",
    fix: "require PR review + a CI gate, and attach eval-score + before/after-hash + approval to AI/AutoLab promotions (the RSI audit log doubles as CC8 evidence)",
    brain_cite: "brain/EXPERTISE-MAP.md JTBD-4.6; brain/KNOWN-PITFALLS.md P11",
    evidenceSignals: [".github/workflows", "ci.yml", "pull_request", "codeowners", "branch-protection", "changelog"],
  },
  {
    control: "CC6.1",
    family: "CC6 — Logical & Physical Access",
    severity: "high",
    evidence_gap:
      "no logical-access-control / RBAC configuration found (authentication + scoped authorization)",
    fix: "wire SSO/RBAC (the MECHANISM is badge's: `badge init`); stamp keeps the access posture + the periodic review",
    brain_cite: "brain/EXPERTISE-MAP.md JTBD-3; brain/OPINIONS.md O18 (one inventory, derived from badge)",
    evidenceSignals: ["auth", "rbac", "authorization", "permission", "scopes", "middleware", "session", "clerk", "workos", "saml", "oidc"],
  },
  {
    control: "CC7.1",
    family: "CC7 — System Monitoring",
    severity: "medium",
    evidence_gap: "no baseline logging/monitoring configuration found",
    fix: "add structured logging + monitoring before layering the tamper-evident audit trail (CC7.2)",
    brain_cite: "brain/EXPERTISE-MAP.md JTBD-4.1",
    evidenceSignals: ["logger", "logging", "pino", "winston", "monitor", "metrics", "tracing"],
  },
];

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage"]);
const SCANNABLE_EXT = new Set([".ts", ".js", ".tsx", ".jsx", ".json", ".yml", ".yaml", ".md", ".env", ".sql", ".toml", ".mjs", ".cjs"]);
const MAX_FILE_BYTES = 256 * 1024;

interface TreeSnapshot {
  readonly haystack: string; // concatenated lowercased filenames + scannable file contents
  readonly words: ReadonlySet<string>; // every word of the haystack, camelCase taken apart: withAuth gives with and auth
  readonly joined: ReadonlySet<string>; // parts that stand together, as one: WorkOS gives workos
}

/** The text of a file. Windows PowerShell and SQL Server save UTF-16, where a UTF-8 reader finds no evidence word. */
function readText(path: string): string {
  const bytes = readFileSync(path);
  const mark = bytes.subarray(0, 2).toString("hex");
  if (mark === "fffe") return new TextDecoder("utf-16le").decode(bytes);
  if (mark === "feff") return new TextDecoder("utf-16be").decode(bytes);
  // Without the mark, every second byte of plain letters is 0: the second of each pair, or the first.
  const start = [...bytes.subarray(0, 1024)];
  const zeros = (half: number) => start.filter((byte, i) => byte === 0 && i % 2 === half).length;
  const most = start.length * 0.35; // of the half that holds the zeros, 7 in 10
  if (start.length > 7 && zeros(1) > most && zeros(0) === 0) return new TextDecoder("utf-16le").decode(bytes);
  if (start.length > 7 && zeros(0) > most && zeros(1) === 0) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

// A signal of one word counts as a whole word, or where a longer word begins or ends with it: nextauth and authtoken count for auth.
// Inside a word it is chance: paperback and headerBackTitle hold rbac, androidConfig holds oidc.
const WHOLE = new Set(["siem", "uar", "pino", "changelog", "codeowners"]); // siempre, spinoff and changeLogo are ordinary
const START = new Set(["otel", "oidc", "saml", "workos", "clerk"]); // oidcClient counts, voidC does not
const ANYWHERE = /authori[sz]|authenticat/; // unauthorized, reauthenticate
const AUTHORITY = /(?:has|granted)authorit/; // Spring's hasAuthority, while "the authority on bread" is no evidence
const ORDINARY = new RegExp(
  [
    "^auth(?:or(?!i[sz])|enti(?!cat|k$)|i[gk])", // author, authorid, authority, authentic, authentique; authentik is a product
    "(?:ob|os|pos|super)sessions?$",
    "(?:[a-z]o|tele|peri|bore)scopes$",
    "^(?:micro|we)?[bcfsv]logg(?:er|ing)s?$|waterlogg",
    "(?:[a-z]o|para|volu)metrics$",
    "retracing$",
    "^clerk(?:s|ly|ships?)$",
    "^saml(?:a|ad|ade|ar|are|at|e|er|es|et|ede|ing[a-z]*)$", // to collect, in Swedish, Danish and Norwegian
  ].join("|"),
);

/** What nearly every repository carries and what says nothing about the app: licence and conduct lines, and the hashes of a lock file. */
const BOILERPLATE = /permission is hereby granted|permission to use, copy|(?:written|explicit) permission|sha(?:1|256|384|512)-[\w+/]+=*/gi;

/** Add the words of a text to the two sets. */
function addWords(text: string, words: Set<string>, joined: Set<string>): void {
  for (const [run] of text.replace(BOILERPLATE, " ").matchAll(/\p{Script=Latin}+/gu)) {
    const parts = run.match(/\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+/gu) ?? [];
    joined.add(run.toLowerCase());
    parts.forEach((part, i) => {
      words.add(part.toLowerCase());
      joined.add(parts.slice(i, i + 2).join("").toLowerCase());
    });
  }
}

/** Walk the target tree once, collecting relative paths + a content haystack. */
function snapshotTree(root: string): TreeSnapshot {
  const paths: string[] = [];
  const contentParts: string[] = [];
  const words = new Set<string>();
  const joined = new Set<string>();
  // Each real directory is walked once. Links between directories would multiply the walk: eight that link to
  // each other took minutes. A second way in still adds its names, since .github may itself be a link.
  const walked = new Map<string, string[]>();

  function walk(dir: string, rel: string): void {
    let entries: string[];
    try {
      const real = realpathSync(dir);
      const before = walked.get(real);
      if (before) {
        for (const name of before) paths.push(`${rel}/${name}`);
        return;
      }
      entries = readdirSync(dir);
      walked.set(real, entries);
    } catch (err) {
      // An unreadable target would read as an empty tree and report every control as a gap.
      if (rel === "") throw new Error(`stamp audit: cannot read target path ${JSON.stringify(dir)}: ${(err as Error).message}`);
      return;
    }
    for (const name of entries) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = join(dir, name);
      const relPath = rel ? `${rel}/${name}` : name;
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      paths.push(relPath);
      if (st.isDirectory()) {
        walk(abs, relPath);
      } else if (st.isFile() && SCANNABLE_EXT.has(extname(name).toLowerCase()) && st.size <= MAX_FILE_BYTES) {
        try {
          const text = readText(abs);
          contentParts.push(text.toLowerCase());
          addWords(text, words, joined);
        } catch {
          // unreadable file — its name still counts as a path signal
        }
      }
    }
  }

  walk(root, "");
  addWords(paths.join("\n"), words, joined);
  return { haystack: `${paths.join("\n").toLowerCase()}\n${contentParts.join("\n")}`, words, joined };
}

/** True iff any of the control's evidence signals appears in the tree. */
function hasEvidence(snap: TreeSnapshot, signals: readonly string[]): boolean {
  const words = [...snap.words];
  return signals.some((sig) => {
    if (/[^a-z]/.test(sig)) return snap.haystack.includes(sig); // audit-log, .github/workflows
    if (snap.words.has(sig) || snap.words.has(`${sig}s`) || (sig.length > 3 && snap.joined.has(sig))) return true;
    if (sig === "auth" && (words.some((w) => ANYWHERE.test(w)) || [...snap.joined].some((w) => AUTHORITY.test(w)))) return true;
    return !WHOLE.has(sig) && words.some((w) => (w.startsWith(sig) || (!START.has(sig) && w.endsWith(sig))) && !ORDINARY.test(w));
  });
}

/**
 * Gap-scan a target app tree for SOC 2 readiness. Returns control-mapped findings for
 * every load-bearing control WITHOUT accepted evidence. NEVER returns "compliant".
 */
export function scanForGaps(targetPath: string, framework = "soc2"): GapReport {
  if (!targetPath || !existsSync(targetPath)) {
    // Graceful, deterministic error shape (chaos: corrupt/empty input).
    throw new Error(`stamp audit: target path not found: ${JSON.stringify(targetPath)}`);
  }
  if (!statSync(targetPath).isDirectory()) {
    // The scan walks a directory; a file would read as an empty tree and report every control as a gap.
    throw new Error(`stamp audit: target path is not a directory: ${JSON.stringify(targetPath)}`);
  }

  const fw = framework.toLowerCase();
  if (fw !== "soc2" && fw !== "iso27001" && fw !== "hipaa") {
    throw new Error(`stamp audit: unsupported framework ${JSON.stringify(framework)} (soc2|iso27001|hipaa)`);
  }

  const snap = snapshotTree(targetPath);
  const findings: Finding[] = [];

  for (const check of SOC2_CHECKS) {
    if (!hasEvidence(snap, check.evidenceSignals)) {
      findings.push({
        control: check.control,
        family: check.family,
        severity: check.severity,
        evidence_gap: check.evidence_gap,
        fix: check.fix,
        brain_cite: check.brain_cite,
      });
    }
  }

  return {
    framework: fw,
    target: targetPath,
    findings,
    controls_checked: SOC2_CHECKS.length,
    readiness_summary: readinessSummaryLocal(findings.length) + (fw === "soc2" ? "" : `. ${SOC2_CHECKS.length} SOC 2 checks ran: this is not a scan of the ${fw === "hipaa" ? "HIPAA rules" : "ISO 27001 controls"}`),
    disclaimer:
      "audit-ready evidence assembled — the attestation is the CPA firm's, never stamp's; readiness is not certification (OP O24)",
  };
}

// Local copy of the readiness phrasing kept identical to constants.readinessSummary, so
// this lib stays importable without a cycle. NEVER emits the claim word an auditor signs.
function readinessSummaryLocal(gapCount: number): string {
  return `audit-ready evidence: ${gapCount} gap${gapCount === 1 ? "" : "s"} (attestation pending the auditor — not certification)`;
}

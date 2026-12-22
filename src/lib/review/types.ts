import type { Importance, Severity } from "../contracts/types";

export type { Importance, Severity };

export type CheckKind = "boilerplate" | "legal" | "business" | "ai";
export type FindingStatus = "issue" | "warning" | "pass";

export type Finding = {
  id: string;
  check: CheckKind;
  category: string; // e.g. "FCRA", "Missing clause", "Termination"
  title: string;
  detail: string;
  severity: Severity;
  status: FindingStatus;
  quote?: string; // text from the contract, used to locate and highlight it
  page?: number;
  recommendation?: string;
  reference?: string; // law or source the finding rests on
  suggestion?: { text: string; source: string; documentId?: string; note?: string }; // note: a legal reviewer's note on the wording
  // Identifies the check across reviews, so feedback on it can be learned from.
  ruleKey?: string;
  // Set when past feedback changed this finding (see src/lib/learning/calibration.ts).
  learning?: { effect: "muted" | "downgraded" | "promoted"; reason: string; originalSeverity: Severity };
};

// Findings saved before rule keys existed get one derived from their id.
export function ruleKeyOf(f: Pick<Finding, "id" | "ruleKey" | "check" | "category" | "title">): string {
  if (f.ruleKey) return f.ruleKey;
  if (f.id.startsWith("legal-")) return `legal:${f.id.slice(6)}`;
  if (f.id.startsWith("biz-")) return `biz:${f.id.slice(4)}`;
  return `${f.check}:${(f.category + " " + f.title).toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 80)}`;
}

export const isMuted = (f: Finding) => f.learning?.effect === "muted";

export type KeyTerm = { label: string; value: string; quote?: string; page?: number };

export type ClauseMatch = {
  heading: string;
  section?: string; // the article or part it sits in
  clauseType: string;
  page: number;
  quote: string;
  similarity: number | null; // best match in the repository, null when there was nothing to compare
  matchedDocument?: { id: string; title: string };
  // the clause library version it most resembles, when the resemblance is close
  library?: { topic: string; label: string; variant: string; similarity: number; validFor: string[]; fits: boolean };
};

export type ReviewResult = {
  contractType: string;
  entity?: string; // nudge | delta | spark | ntpl | usa, empty when not set
  facts?: { values: import("../checks/facts").ContractFacts; source: import("../checks/facts").FactSource };
  detectedType: string;
  detectedConfidence: number;
  detectedLearned?: boolean; // the type came from the model trained on corrections
  typeFromRegister?: import("../register/type").RegisterTypeChoice; // detection was unsure, so the contract register's nature decided the type
  summary: string;
  summarySource: "ai" | "rules";
  keyTerms: KeyTerm[];
  findings: Finding[];
  clauses: ClauseMatch[];
  comparedWith: { id: string; title: string; similarity: number; isTemplate: boolean }[];
  coverage: { expected: number; present: number; basis: "repository" | "baseline"; basisCount: number };
  checksRun: { legalRules: number; businessRules: number; repositoryDocs: number; libraryClauses?: number };
  ai: { status: "off" | "pending" | "done" | "failed"; model?: string; error?: string; discarded?: number }; // discarded: AI points left out because their quote was not found in the contract
  register?: RegisterContext; // the contract register's record of this contract, when its counterparty is in the register
  deal?: import("./deal").DealSummary; // what the deal is before any clause: our role, whose paper, funds, escalation (reviews from before December 2026 have none)
};

// What the team's contract register says about the contract under review.
export type RegisterContext = {
  record: import("../register/match").RegisterRecord; // the row for this contract
  matchedName: string; // the register name found
  how: "counterparty" | "text"; // matched the contract's counterparty, or found in its text
  quote?: string;
  page?: number;
  rows: import("../register/match").RegisterRecord[]; // every row for this counterparty (e.g. one per entity)
  programmeRows: number; // rows in the same programme
  inRepository: { id: string; title: string; entity: string }[]; // stored contracts with this counterparty
};

export const SEVERITY_ORDER: Severity[] = ["critical", "important", "drafting", "confirm", "info"];

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  important: "Important",
  drafting: "Drafting",
  confirm: "Confirm",
  info: "Note",
};

// What each severity means (the team's legal review approach, section 8).
export const SEVERITY_MEANING: Record<Severity, string> = {
  critical: "Could make the contract invalid, unenforceable or non-compliant, or expose us to significant loss. Must be fixed before signing.",
  important: "Weakens our position or creates ambiguity likely to cause a dispute. Should be fixed.",
  drafting: "Grammar, consistency or formatting. Fix if time permits.",
  confirm: "A fact the tool cannot verify. The reviewer must confirm it.",
  info: "A passed check or a note.",
};

// Severities a person can pick for a rule or a flagged point.
export const PICKABLE_SEVERITIES: Severity[] = ["critical", "important", "drafting", "confirm"];

// Feedback moves findings along this ladder; confirm and info stay as they are.
export const SEVERITY_LADDER: Severity[] = ["critical", "important", "drafting"];

// Issues count fully, warnings half. The total is eased onto 0-100 so a few
// serious problems already read as high risk without everything saturating.
export const RISK_WEIGHT: Record<Severity, number> = { critical: 25, important: 8, drafting: 1, confirm: 2, info: 0 };

// The five-level scale used before December 2026, for data saved under it
// (stored reviews, rule settings, export bundles).
export const LEGACY_SEVERITY: Record<string, Severity> = { high: "important", medium: "important", low: "drafting" };

export function normSeverity(s: unknown, fallback: Severity = "important"): Severity {
  const v = String(s ?? "");
  if ((SEVERITY_ORDER as string[]).includes(v)) return v as Severity;
  return LEGACY_SEVERITY[v] ?? fallback;
}

// A missing clause's severity from the clause type's importance.
export const IMPORTANCE_SEVERITY: Record<Importance, Severity> = { critical: "critical", high: "important", medium: "important", low: "drafting", info: "info" };

// A saved review result, with severities from before December 2026 mapped onto the current scale.
export function readResult(json: string): ReviewResult {
  const r = JSON.parse(json) as ReviewResult;
  for (const f of r.findings ?? []) {
    f.severity = normSeverity(f.severity);
    if (f.learning) f.learning.originalSeverity = normSeverity(f.learning.originalSeverity);
  }
  return r;
}

export function riskScore(findings: Finding[]): number {
  let points = 0;
  for (const f of findings) {
    if (isMuted(f)) continue;
    if (f.status === "issue") points += RISK_WEIGHT[f.severity];
    else if (f.status === "warning") points += RISK_WEIGHT[f.severity] / 2;
  }
  return Math.round(100 * (1 - Math.exp(-points / 80)));
}

export function riskBand(score: number): { label: string; tone: "moss" | "gold" | "clay" } {
  if (score >= 50) return { label: "High risk", tone: "clay" };
  if (score >= 20) return { label: "Needs attention", tone: "gold" };
  return { label: "Low risk", tone: "moss" };
}

// The 3 to 6 points that matter most, ordered by severity (issues before
// points to check at the same severity), for the top of every review.
export function topPoints(findings: Finding[], max = 6): Finding[] {
  const rank = (f: Finding) => SEVERITY_ORDER.indexOf(f.severity) * 2 + (f.status === "issue" ? 0 : 1);
  return findings
    .filter((f) => !isMuted(f) && f.status !== "pass" && (f.severity === "critical" || f.severity === "important"))
    .map((f, i) => ({ f, i }))
    .sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i)
    .slice(0, max)
    .map(({ f }) => f);
}

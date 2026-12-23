import { isMuted, riskBand, SEVERITY_LABEL, SEVERITY_ORDER, topPoints, normSeverity, type CheckKind, type Finding, type ReviewResult } from "../review/types";
import type { WordComment } from "./docx";

// The margin comments for a review's Word copy (the team's legal review
// approach, section 9): a summary on the first paragraph, then one comment per
// open point, anchored to the wording it quotes, stating the problem, what to
// do and any suggested wording. Points the team marked as not relevant, muted
// points and passed checks are left out; issues the team flagged as missed are
// included.

const CHECK_LABEL: Record<CheckKind, string> = {
  boilerplate: "Boilerplate check",
  legal: "Legal check",
  business: "Business rule",
  ai: "AI review",
};

const PAPER_WORDS: Record<"ours" | "edited" | "theirs", string> = {
  ours: "our template. Review for consistency and gaps.",
  edited: "our template with substantial changes. Review every change.",
  theirs: "not one of our templates, likely the counterparty's draft. Review for risk and push back.",
};

export type MissedForWord = { quote: string; note: string; severity: string; userName: string };

export type WordCommentsInput = {
  result: ReviewResult;
  riskScore: number;
  notRelevant: Set<string>; // finding ids the team marked as not relevant
  missed: MissedForWord[];
  fromText: boolean; // the Word copy was made from a PDF's or text file's text
};

// Where suggested wording came from, without naming another contract: the
// file may be sent on to the other side.
const fromSignedContract = (s: NonNullable<Finding["suggestion"]>) => !!s.documentId && !/\(approved template\)/.test(s.source);

function sourceLabel(s: NonNullable<Finding["suggestion"]>): string {
  if (!s.documentId) return s.source;
  return /\(approved template\)/.test(s.source) ? "our approved template" : "one of our signed contracts";
}

// Titles of other contracts in the repository, with the words that replace
// them: the comments can be sent to the other side, who should not learn
// whom else we contract with.
export function otherContracts(result: ReviewResult): [string, string][] {
  const names = new Map<string, string>();
  for (const c of result.comparedWith ?? []) names.set(c.title, c.isTemplate ? "our template" : "another of our contracts");
  for (const c of result.clauses ?? []) if (c.matchedDocument && !names.has(c.matchedDocument.title)) names.set(c.matchedDocument.title, "another of our contracts");
  if (result.deal?.paper.templateTitle && !names.has(result.deal.paper.templateTitle)) names.set(result.deal.paper.templateTitle, "our template");
  return [...names].filter(([t]) => t.trim().length >= 4).sort((a, b) => b[0].length - a[0].length);
}

export function scrub(text: string, names: [string, string][]): string {
  let out = text;
  for (const [title, words] of names) out = out.split(`"${title}"`).join(words).split(`“${title}”`).join(words).split(title).join(words);
  return out;
}

export function findingComment(f: Finding): WordComment {
  const label = SEVERITY_LABEL[f.severity] + (f.status === "warning" ? ", to check" : "");
  const lines = [f.detail];
  if (f.recommendation) lines.push(`What to do: ${f.recommendation}`);
  if (f.suggestion?.text) {
    // wording lifted from a signed contract can name that contract's parties
    if (fromSignedContract(f.suggestion)) lines.push(`Suggested wording: on the review page (${sourceLabel(f.suggestion)}, so it may name its parties).`);
    else {
      lines.push(`Suggested wording (${sourceLabel(f.suggestion)}): ${f.suggestion.text}`);
      if (f.suggestion.note) lines.push(f.suggestion.note);
    }
  }
  if (f.reference) lines.push(`Reference: ${f.reference}`);
  lines.push(`${CHECK_LABEL[f.check]}${f.category ? ` · ${f.category}` : ""}`);
  return { quote: f.quote, heading: `${label}: ${f.title}`, lines };
}

export function openFindings(result: ReviewResult, notRelevant: Set<string>): Finding[] {
  return result.findings
    .filter((f) => f.status !== "pass" && !isMuted(f) && !notRelevant.has(f.id))
    .map((f, i) => ({ f, i }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.f.severity) - SEVERITY_ORDER.indexOf(b.f.severity) || a.i - b.i)
    .map(({ f }) => f);
}

export function wordComments({ result, riskScore, notRelevant, missed, fromText }: WordCommentsInput): WordComment[] {
  const open = openFindings(result, notRelevant);
  const band = riskBand(riskScore);
  const top = topPoints(result.findings).filter((f) => !notRelevant.has(f.id));

  const summary: string[] = [result.summary];
  const deal = result.deal;
  if (deal?.role) summary.push(`Our side: ${deal.role.label}.`);
  if (deal?.paper) summary.push(`Whose paper: ${PAPER_WORDS[deal.paper.kind]}`);
  if (deal?.escalate.length) summary.push(`Escalate before signing: ${deal.escalate.map((e) => e.reason).join("; ")}.`);
  if (top.length) {
    summary.push("Start here:");
    top.forEach((f, i) => summary.push(`${i + 1}. ${SEVERITY_LABEL[f.severity]}: ${f.title}`));
  }
  const count = open.length + missed.length;
  summary.push(
    count
      ? `${count} comment${count === 1 ? "" : "s"} follow, one per point, on the wording each one is about. Points with no wording to point to (a missing clause, for example) sit on this first paragraph.`
      : "No open points.",
  );
  if (fromText) summary.push("This Word copy was made from the contract's text, so its layout and numbering may differ from the original.");
  summary.push("These comments are yours to edit or delete. Delete this summary before sending the file to the other side.");

  const names = otherContracts(result);
  const all: WordComment[] = [
    { heading: `Review summary: risk ${riskScore}/100 (${band.label.toLowerCase()})`, lines: summary },
    ...open.map(findingComment),
    ...missed.map((m) => ({
      quote: m.quote,
      heading: `${SEVERITY_LABEL[normSeverity(m.severity)]}: flagged by ${m.userName || "the team"}`,
      lines: [m.note],
    })),
  ];
  return all.map((c) => ({ ...c, heading: scrub(c.heading, names), lines: c.lines.map((l) => scrub(l, names)) }));
}

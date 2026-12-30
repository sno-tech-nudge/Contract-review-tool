import { classifyClause } from "../contracts/classify";
import type { Segment } from "../contracts/segment";
import { BASELINE_EXPECTED, CLAUSE_TYPES, clauseTypeLabel, contractTypeLabel, type ClauseType, type ContractType, type Importance, type Severity, lowerLabel } from "../contracts/types";
import { cosine, TfIdf, type Vector } from "../text/similarity";
import { dataTokens, hasSlot, readingWords, templateChanges, withoutSlotFill, withoutSlots, type TemplateChange } from "../text/variable";
import { DocText, excerpt, unwrapLines } from "../text/locate";
import { IMPORTANCE_SEVERITY, type ClauseMatch, type Finding, type ReviewResult } from "../review/types";
import { MODEL_CLAUSES, MODEL_CLAUSE_SOURCE } from "./model-clauses";
import type { LibraryEntry } from "../library";
import { displayClauseText } from "../library/parse";
import { pluralTypeName, splitTypes, usLawReference, validForPhrase } from "../library/interpret";
import { bestMatch, SAME_CLAUSE, SAME_MEANING, type Semantic } from "../review/semantic";
import { CLAUSE_VIEW_LABEL, clauseTextKey, LIBRARY_STATUS_LABEL, maskPersonalData, offerable, type ClauseReviewNote, type ClauseView, type LibraryStatus } from "../library/review-text";

export type RepoDocument = {
  id: string;
  title: string;
  contractType: string;
  entity?: string;
  fileName?: string;
  isTemplate: boolean;
  text: string;
  clauses: { heading: string; text: string; clauseType: string }[];
};

type RepoClause = {
  docId: string;
  docEntity: string;
  docTitle: string;
  isTemplate: boolean;
  docType: string;
  heading: string;
  text: string;
  types: ClauseType[];
  tokens: string[]; // data left out, template blanks kept as slots (text/variable.ts)
  vector: Vector;
};

export const ALIGNED = 0.55;
export const DIFFERENT = 0.25;
// A contract clause counts as a given clause-library version from here up.
// Measured on our contracts: clauses drafted from a library version 0.45+,
// unrelated drafting at most 0.39.
export const LIBRARY_MATCH = 0.45;

type LibraryClause = LibraryEntry & { types: ClauseType[]; validTypes: ContractType[]; us: boolean; tokens: string[]; vector: Vector };

const librarySource = (l: LibraryEntry) =>
  `Clause library: ${l.topic} (${l.label}${l.variant === "standard" ? ", standard" : ""}${l.status === "draft" ? ", draft to approve" : ""})`;
// A contract clause this close in words to reviewed wording reuses it.
export const REUSED = 0.8;
type Reviews = Map<string, ClauseReviewNote>;
const libraryNote = (l: LibraryEntry) => (l.reviewNote ? `${LIBRARY_STATUS_LABEL[l.status as LibraryStatus] ?? "Legal review"}: ${l.reviewNote}` : undefined);
// the legal reviewer's note on a wording, when it asks for a change
function reviewNote(reviews: Reviews, text: string): { view: ClauseView; note: string; reviewer: string } | null {
  const r = reviews.get(clauseTextKey(text));
  return r && r.view && r.view !== "use" && r.note ? { view: r.view, note: r.note, reviewer: r.reviewer } : null;
}
const noteLine = (r: { view: ClauseView; note: string } | null) => (r ? `Legal review (${CLAUSE_VIEW_LABEL[r.view].toLowerCase()}): ${r.note}` : undefined);
// written for this kind of contract (or for any), whatever its legal system
const meantFor = (l: LibraryClause, contractType: string) => !l.validTypes.length || l.validTypes.includes(contractType as ContractType);
// safe to offer as wording for this contract: approved (or a reviewer's
// draft), not resting on US law, meant for this kind of contract
const fits = (l: LibraryClause, contractType: string) => offerable(l.status) && !l.us && meantFor(l, contractType);

// The library version to use for this kind of contract: one written for it,
// else the standard version, else any version that is not limited elsewhere.
function libraryChoice(entries: LibraryClause[], contractType: string): LibraryClause | undefined {
  const usable = entries.filter((l) => fits(l, contractType));
  return (
    usable.find((l) => l.validTypes.includes(contractType as ContractType)) ??
    usable.find((l) => l.variant === "standard") ??
    usable[0]
  );
}

// A wording departure is one step less serious than missing the clause altogether.
const downgrade: Record<Importance, Severity> = { critical: "important", high: "important", medium: "drafting", low: "drafting", info: "info" };

// One-sided or unusual terms worth a second look in any contract.
const RISKY_TERMS: { re: RegExp; title: string; detail: string; severity: Severity; recommendation: string }[] = [
  {
    re: /unlimited liability|liability (?:shall be |is )?unlimited|liable (?:to [^.]{0,40})?for (?:any and )?all (?:losses|loss|damages|claims)[^.]{0,80}(?:howsoever|however|whatsoever) (?:arising|caused)|without (?:any )?limit(?:ation)? (?:of|on|to) (?:its |their )?liability/i,
    title: "Unlimited liability",
    detail: "The contract exposes a party to liability with no cap.",
    severity: "critical",
    recommendation: "Cap aggregate liability, typically at the contract value, with carve-outs only for fraud and wilful misconduct.",
  },
  {
    re: /indemnif[^.]{0,200}(?:indirect|consequential|loss of profits?|special damages)/i,
    title: "Indemnity extends to indirect or consequential losses",
    detail: "The indemnity appears to cover indirect, consequential or lost-profit losses, which can be open-ended.",
    severity: "important",
    recommendation: "Limit the indemnity to direct losses caused by the indemnifying party's breach, negligence or misconduct.",
  },
  {
    re: /terminat[^.]{0,120}(?:at any time|without (?:any )?(?:prior )?notice|without (?:assigning|giving|stating) (?:any )?reasons?)/i,
    title: "Termination at will or without notice",
    detail: "One party can end the contract at any time or without notice. Check whether this right is mutual and whether spent or committed funds are protected.",
    severity: "important",
    recommendation: "Make termination for convenience mutual, require at least 30 days' written notice, and protect costs already incurred or committed.",
  },
  {
    re: /(?:may|reserves? the right to)\s+(?:amend|modify|vary|change)[^.]{0,100}(?:at any time|unilaterally|(?:its|their) sole discretion)/i,
    title: "One party can change the terms alone",
    detail: "The contract lets one party amend terms without the other's agreement.",
    severity: "important",
    recommendation: "Require amendments to be in writing and signed by both parties.",
  },
  {
    re: /(?:assign|vest|belong)[^.]{0,140}(?:pre-?existing|background) (?:intellectual property|ip)/i,
    title: "Pre-existing intellectual property may be transferred",
    detail: "The IP clause appears to reach intellectual property that existed before this contract.",
    severity: "important",
    recommendation: "Each party should keep its pre-existing IP; only grant a licence to it where needed for the project.",
  },
  {
    re: /refund (?:the )?(?:entire|full|whole|total|all(?: of the)?) (?:grant|amount|funds?|contribution)/i,
    title: "Full refund of funds, including spent amounts",
    detail: "The contract may require the full amount to be returned, not just unspent funds.",
    severity: "important",
    recommendation: "Limit refunds to unspent or misused funds; spent and committed funds used per the budget should not be clawed back.",
  },
  {
    re: /claw-?back/i,
    title: "Clawback right",
    detail: "The contract includes a clawback. Check the triggers and that it is limited to misused or unspent funds.",
    severity: "important",
    recommendation: "Tie clawback to specific, objective triggers such as proven misuse, with a right to respond first.",
  },
];

function presentInText(doc: DocText, type: ClauseType): boolean {
  const def = CLAUSE_TYPES[type];
  // a sub-heading somewhere: on its own line ("Governing Law"), or inline
  // after a sub-clause number ("18.2 Amendment: any amendment…")
  for (const h of def.heading) {
    const word = h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // headings start with a capital: "transfer to the bank account" is a wrapped sentence
    const ownLine = new RegExp(`(^|\\n)\\s*(?:\\d{1,2}(?:\\.\\d{1,2})*\\.?\\s*)?(${word}[a-z]*)\\b[^\\n]{0,40}(\\n|[.:])`, "gi");
    const inline = new RegExp(`\\b\\d{1,2}\\.\\d{1,2}\\.?\\s+${word}[a-z]*\\s*[:.\\-–]`, "i");
    for (const m of doc.full.matchAll(ownLine)) if (/^[A-Z]/.test(m[2])) return true;
    if (inline.test(doc.flat)) return true;
  }
  // one decisive phrase anywhere ("entire agreement", "unspent") is enough
  const flat = doc.flat.toLowerCase();
  if (((def as { strong?: readonly string[] }).strong ?? []).some((p) => flat.includes(p))) return true;
  let hits = 0;
  for (const b of def.body) if (doc.lower.includes(b)) hits++;
  return hits >= 2;
}

function pickSuggestion(type: ClauseType, repoClauses: RepoClause[], library: LibraryClause[], contractType: string, entity: string, docScores: Map<string, number>, reviews: Reviews) {
  const candidates = repoClauses.filter((c) => c.types[0] === type);
  candidates.sort((a, b) => {
    // our own entity's contracts first: the*delta wording for a the*delta contract
    const rank = (c: RepoClause) => (c.isTemplate ? 2 : 0) + (c.docType === contractType ? 1 : 0) + (entity && c.docEntity === entity ? 1 : 0) + (docScores.get(c.docId) ?? 0);
    return rank(b) - rank(a);
  });
  const fromRepo = (c: RepoClause) => {
    // personal and bank details from the signed contract are not passed on
    const text = maskPersonalData(unwrapLines(c.text));
    return { text, source: c.docTitle + (c.isTemplate ? " (approved template)" : ""), documentId: c.docId, note: noteLine(reviewNote(reviews, text)) };
  };
  const fromLibrary = (l: LibraryClause) => ({ text: displayClauseText(l.text), source: librarySource(l), note: libraryNote(l) });
  // Only library topics that are the clause itself ("Effect of Termination"
  // for termination), not one aspect of it ("Marking" for confidentiality).
  const whole = library.filter((l) => l.types[0] === type && CLAUSE_TYPES[type].heading.some((h) => l.topic.toLowerCase().includes(h)));
  const approved = libraryChoice(whole.filter((l) => l.status === "approved"), contractType);
  const draft = libraryChoice(whole.filter((l) => l.status === "draft"), contractType);
  // An approved template wins, then approved library wording (one written
  // for this kind of contract first), then our own past drafting, then a
  // legal reviewer's draft, and last the starter wording.
  if (candidates[0]?.isTemplate) return fromRepo(candidates[0]);
  if (approved) return fromLibrary(approved);
  if (candidates[0]) return fromRepo(candidates[0]);
  if (draft) return fromLibrary(draft);
  const model = MODEL_CLAUSES[type];
  if (model) return { text: model, source: MODEL_CLAUSE_SOURCE, note: noteLine(reviewNote(reviews, model)) };
  return undefined;
}

const cutRun = (run: string) => (run.length > 140 ? `${run.slice(0, 139).trimEnd()}…` : run);

// The contract's own sentence that holds the first added wording, so the
// viewer can highlight it.
function changeQuote(text: string, change: TemplateChange): string | undefined {
  const run = change.added[0];
  if (!run) return undefined;
  const probe = run.split(" ").slice(0, 4).join(" ");
  const sentences = text.split(/(?<=[.;:])\s+|\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const hit = sentences.find((x) => readingWords(x).join(" ").includes(probe));
  return hit ? excerpt(hit, 300) : undefined;
}

function describeChanges(templateTitle: string, change: TemplateChange): string {
  const show = (runs: string[]) => runs.slice(0, 2).map((r) => `"${cutRun(r)}"`).join(" and ") + (runs.length > 2 ? ` and ${runs.length - 2} more` : "");
  const parts = [change.added.length && `adds ${show(change.added)}`, change.removed.length && `leaves out ${show(change.removed)}`].filter(Boolean);
  return `Compared with "${templateTitle}", with names, dates, amounts and other filled-in details left out, it ${parts.join("; and ")}.`;
}

export function runBoilerplateCheck(input: {
  doc: DocText;
  segments: Segment[];
  contractType: ContractType;
  repository: RepoDocument[];
  library?: LibraryEntry[];
  entity?: string;
  // meaning vectors, aligned with segments, the repository's clauses (in
  // document then clause order) and the library; null when unavailable
  semantic?: Semantic | null;
  // a legal reviewer's views of clause wording, by text key
  clauseReviews?: ClauseReviewNote[];
}): Pick<ReviewResult, "clauses" | "comparedWith" | "coverage"> & { findings: Finding[] } {
  const { doc, segments, contractType, repository, library: libraryEntries = [], entity = "", semantic = null } = input;
  const reviews: Reviews = new Map((input.clauseReviews ?? []).map((r) => [r.textKey, r]));
  const findings: Finding[] = [];
  // Ids and rule keys describe what a finding is about, not its order, so
  // feedback stays attached to the right finding across re-runs and reviews.
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  // Build a shared vocabulary over the repository and this contract. Dates,
  // amounts, names and other contract-specific data are left out of every
  // comparison, and the words typed into a template's blanks are not counted
  // against it (src/lib/text/variable.ts): only the drafting is compared.
  const repoClauses: RepoClause[] = [];
  const tokenised = repository.flatMap((d) =>
    d.clauses.map((c) => ({ d, c, tokens: dataTokens(c.text) }))
  );
  const segTokens = segments.map((s) => withoutSlots(dataTokens(s.text)));
  const libTokens = libraryEntries.map((l) => dataTokens(`${l.title} ${l.text}`));
  const idf = new TfIdf([...tokenised.map((t) => withoutSlots(t.tokens)), ...libTokens.map(withoutSlots), ...segTokens]);
  // word similarity of contract clause i to standard wording
  const wordScore = (i: number, vector: Vector, standard: { tokens: string[]; vector: Vector }) =>
    hasSlot(standard.tokens) ? cosine(idf.vector(withoutSlotFill(segTokens[i], standard.tokens)), standard.vector) : cosine(vector, standard.vector);
  const library: LibraryClause[] = libraryEntries.map((l, i) => ({
    ...l,
    types: [l.clauseType as ClauseType],
    validTypes: splitTypes(l.validFor),
    us: l.jurisdiction === "us",
    tokens: libTokens[i],
    vector: idf.vector(withoutSlots(libTokens[i])),
  }));
  for (const { d, c, tokens } of tokenised) {
    const classified = classifyClause(c.heading, c.text);
    repoClauses.push({
      docId: d.id,
      docEntity: d.entity ?? "",
      docTitle: d.title,
      isTemplate: d.isTemplate,
      docType: d.contractType,
      heading: c.heading,
      text: c.text,
      // the stored type comes first: people may have corrected it
      types: [c.clauseType as ClauseType, ...classified.types.filter((t) => t !== c.clauseType)],
      tokens,
      vector: idf.vector(withoutSlots(tokens)),
    });
  }

  // Wording the legal reviewer commented on. It is compared with the contract
  // but left out of the vocabulary above, so it does not shift other scores.
  const commented = (input.clauseReviews ?? []).flatMap((r) => {
    if (!r.text || !r.clauseType || r.clauseType === "other" || !r.note || !r.view || r.view === "use") return [];
    const tokens = dataTokens(r.text);
    return [{ view: r.view, note: r.note, reviewer: r.reviewer, type: r.clauseType as ClauseType, tokens, vector: idf.vector(withoutSlots(tokens)) }];
  });

  // Whole-document similarity: which repository contracts is this closest to?
  const docTokens = repository.map((d) => withoutSlots(dataTokens(d.text)));
  const selfTokens = withoutSlots(dataTokens(doc.full));
  const docIdf = new TfIdf([...docTokens, selfTokens]);
  const self = docIdf.vector(selfTokens);
  const comparedWith = repository
    .map((d, i) => ({ id: d.id, title: d.title, isTemplate: d.isTemplate, similarity: cosine(self, docIdf.vector(docTokens[i])) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5)
    .map((c) => ({ ...c, similarity: Math.round(c.similarity * 100) / 100 }));
  const docScores = new Map(comparedWith.map((c) => [c.id, c.similarity]));

  // ── Coverage: which clauses should be here? ──
  const sameType = repository.filter((d) => d.contractType === contractType);
  let expected: ClauseType[];
  let basis: "repository" | "baseline" = "baseline";
  const typeCounts = new Map<ClauseType, number>();
  if (sameType.length >= 2) {
    basis = "repository";
    for (const d of sameType) {
      const types = new Set(repoClauses.filter((c) => c.docId === d.id).flatMap((c) => c.types));
      for (const t of types) typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
    }
    const learned = [...typeCounts].filter(([t, c]) => t !== "other" && c >= 2 && c / sameType.length >= 0.6).map(([t]) => t);
    const essentials = BASELINE_EXPECTED[contractType].filter((t) => CLAUSE_TYPES[t].importance === "high");
    expected = Array.from(new Set([...learned, ...essentials]));
  } else {
    expected = BASELINE_EXPECTED[contractType];
  }

  const presentTypes = new Set(segments.flatMap((s) => s.types));
  let present = 0;
  for (const type of expected) {
    if (presentTypes.has(type) || presentInText(doc, type)) {
      present++;
      continue;
    }
    const count = typeCounts.get(type);
    findings.push({
      id: `bp-missing-${type}`,
      ruleKey: `bp:missing:${type}`,
      check: "boilerplate",
      category: "Missing clause",
      title: `No ${lowerLabel(clauseTypeLabel(type))} clause`,
      detail:
        basis === "repository" && count
          ? `Found in ${count} of ${sameType.length} ${lowerLabel(contractTypeLabel(contractType))}s in the repository, but not in this contract.`
          : `A standard ${lowerLabel(contractTypeLabel(contractType))} usually includes ${/^[aeiou]/i.test(clauseTypeLabel(type)) ? "an" : "a"} ${lowerLabel(clauseTypeLabel(type))} clause.`,
      severity: IMPORTANCE_SEVERITY[CLAUSE_TYPES[type].importance],
      status: "issue",
      recommendation: "Add the clause, or confirm with the counterparty why it has been left out.",
      suggestion: pickSuggestion(type, repoClauses, library, contractType, entity, docScores, reviews),
    });
  }

  // ── Clause-by-clause comparison against repository wording ──
  const clauses: ClauseMatch[] = segments.map((s, i) => {
    const vector = idf.vector(segTokens[i]);
    const candidates = repoClauses.filter((c) => s.type !== "other" && c.types.includes(s.type));
    let best: RepoClause | null = null;
    let bestScore = -1;
    for (const c of candidates) {
      const score = wordScore(i, vector, c) + (c.isTemplate ? 0.03 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    // The clause library version this clause was drafted from, if any.
    let lib: LibraryClause | null = null;
    let libScore = 0;
    for (const l of library) {
      if (s.type !== "other" ? !s.types.includes(l.types[0]) : l.types[0] !== "other") continue;
      const score = wordScore(i, vector, l);
      if (score > libScore) {
        libScore = score;
        lib = l;
      }
    }
    if (libScore < LIBRARY_MATCH) lib = null;
    // a library version reworded beyond word matching, recognised by meaning
    const segVec = semantic?.segments[i];
    if (!lib && segVec && semantic && s.type !== "other") {
      const m = bestMatch(segVec, semantic.library, (j) => s.types.includes(library[j].types[0]));
      if (m && m.score >= SAME_CLAUSE) [lib, libScore] = [library[m.index], m.score];
    }
    const repoScore = bestScore;
    // a close library version is a better reference than looser repository drafting
    const libraryIsReference = !!lib && libScore > bestScore;
    if (libraryIsReference) bestScore = libScore;

    const similarity = best || libraryIsReference ? Math.min(1, Math.round(bestScore * 100) / 100) : null;
    const quote = excerpt(s.text, 200);
    const label = clauseTypeLabel(s.type);
    const importance = CLAUSE_TYPES[s.type].importance;
    const reference = libraryIsReference && lib ? librarySource(lib) : best?.docTitle;
    const bestText = best ? maskPersonalData(unwrapLines(best.text)) : "";
    // never offer as wording a library version that is not approved
    const referenceSuggestion = libraryIsReference && lib
      ? offerable(lib.status) ? { text: displayClauseText(lib.text), source: librarySource(lib), note: libraryNote(lib) } : undefined
      : best
        ? { text: bestText, source: best.docTitle + (best.isTemplate ? " (approved template)" : ""), documentId: best.docId, note: noteLine(reviewNote(reviews, bestText)) }
        : undefined;

    // ── Wording a legal reviewer has already looked at ──
    // The contract reuses library wording or a past contract's clause that
    // the legal review marked not for our use, or to change when reused.
    const libFlag = lib && libScore >= REUSED && (lib.status === "not_for_use" || (lib.status === "reference" && lib.reviewNote)) ? lib : null;
    const repoFlag = best && repoScore >= REUSED ? reviewNote(reviews, bestText) : null;
    // or wording from a reviewed list whose contract is not in the repository;
    // for wording the library holds, its status there (someone may have approved
    // it since) decides
    let listFlag: { view: ClauseView; note: string; score: number } | null = null;
    if (!libFlag && !repoFlag && !(lib && libScore >= REUSED)) {
      for (const r of commented) {
        if (!s.types.includes(r.type)) continue;
        const score = wordScore(i, vector, r);
        if (score >= REUSED && score > (listFlag?.score ?? 0)) listFlag = { view: r.view as ClauseView, note: r.note, score };
      }
    }
    if ((libFlag || repoFlag || listFlag) && s.type !== "parties" && s.type !== "signatures") {
      const view: ClauseView = libFlag ? (libFlag.status === "not_for_use" ? "not_for_use" : "change") : (repoFlag ?? listFlag)!.view;
      const notForUse = view === "not_for_use";
      const where = libFlag
        ? `the clause library's "${libFlag.topic}" (${libFlag.label}), ${Math.round(libScore * 100)}% the same`
        : repoFlag
          ? `the clause in "${best!.docTitle}", ${Math.round(repoScore * 100)}% the same`
          : `wording from the legal reviewer's list, ${Math.round(listFlag!.score * 100)}% the same`;
      const note = libFlag ? libFlag.reviewNote : (repoFlag ?? listFlag)!.note;
      const better = pickSuggestion(s.type, repoClauses.filter((c) => c !== best), library, contractType, entity, docScores, reviews);
      findings.push({
        id: `lib-review-${s.position}`, ruleKey: `lib:review:${view}`, check: "boilerplate", category: "Clause library", status: "warning",
        severity: notForUse ? "important" : "drafting",
        title: notForUse ? `${label} follows wording marked not for our use` : `${label}: legal review note on this wording`,
        detail: `This clause reuses ${where}, which the legal review marked "${CLAUSE_VIEW_LABEL[view].toLowerCase()}"${note ? `: ${note}` : "."}`,
        quote, page: s.page,
        recommendation: notForUse ? "Replace it with approved wording, or take it out if it does not apply to this contract." : "Apply the reviewer's note before this goes out.",
        suggestion: notForUse ? better : undefined,
      });
    }

    // Worded differently, but does it mean the same as standard wording?
    let sameMeaning: { source: string; score: number } | null = null;
    if (segVec && semantic && similarity !== null && similarity < ALIGNED && s.type !== "other") {
      const repo = bestMatch(segVec, semantic.repository, (j) => repoClauses[j].types.includes(s.type));
      const libm = bestMatch(segVec, semantic.library, (j) => library[j].types[0] === s.type && !library[j].us);
      const top = [repo && { source: repoClauses[repo.index].docTitle, score: repo.score }, libm && { source: librarySource(library[libm.index]), score: libm.score }]
        .filter((x): x is { source: string; score: number } => !!x)
        .sort((a, b) => b.score - a.score)[0];
      if (top && top.score >= SAME_MEANING) sameMeaning = top;
    }

    // Matched to an approved template: list exactly what was changed from
    // its drafting, since a clause can stay broadly similar while one
    // sentence turns it around. Filled-in blanks and data are not changes.
    const change = best?.isTemplate && !libraryIsReference ? templateChanges(s.text, best.text) : null;

    if (reference && similarity !== null && s.type !== "parties" && s.type !== "signatures") {
      const pct = Math.round(similarity * 100);
      if (change && best && (sameMeaning || similarity >= ALIGNED)) {
        findings.push({
          id: `bp-wording-${s.position}`, ruleKey: `bp:wording:${s.type}`, check: "boilerplate", category: label, status: "warning",
          severity: downgrade[importance],
          title: `${label} changed from the template`,
          detail: describeChanges(best.docTitle, change),
          quote: changeQuote(s.text, change) ?? quote, page: s.page,
          recommendation: "Check each change against the template and keep only the ones that were agreed on purpose.",
          suggestion: referenceSuggestion,
        });
      } else if (sameMeaning) {
        findings.push({
          id: `bp-wording-${s.position}`, ruleKey: `bp:wording:${s.type}`, check: "boilerplate", category: label, status: "pass", severity: "info",
          title: `${label} means the same as standard wording`,
          detail: `Worded differently, but it says the same as "${sameMeaning.source}" (${Math.round(sameMeaning.score * 100)}% match in meaning).`,
          quote, page: s.page,
        });
      } else if (similarity >= ALIGNED) {
        findings.push({
          id: `bp-wording-${s.position}`, ruleKey: `bp:wording:${s.type}`, check: "boilerplate", category: label, status: "pass", severity: "info",
          title: `${label} follows standard wording`,
          detail: `${pct}% similar to "${reference}"${best?.isTemplate && !libraryIsReference ? ", with filled-in details left out" : ""}.`,
          quote, page: s.page,
        });
      } else {
        findings.push({
          id: `bp-wording-${s.position}`, ruleKey: `bp:wording:${s.type}`, check: "boilerplate", category: label, status: "warning",
          severity: similarity >= DIFFERENT ? downgrade[importance] : importance === "info" ? "drafting" : downgrade[importance],
          title: similarity >= DIFFERENT ? `${label} differs from standard wording` : `${label} is drafted unlike anything in the repository`,
          detail: `Closest standard wording is "${reference}" at ${pct}% similarity. ${change && best ? describeChanges(best.docTitle, change) : "Compare the two before accepting this wording."}`,
          quote, page: s.page,
          recommendation: "Read this clause against the standard version and keep any departures deliberate.",
          suggestion: referenceSuggestion,
        });
      }
    }

    // ── Is this the right version for this kind of contract? ──
    const usRef = usLawReference(s.text);
    if (usRef) {
      const alt = lib ? libraryChoice(library.filter((l) => l.topic === lib!.topic), contractType) : undefined;
      findings.push({
        id: `lib-us-law-${s.position}`, ruleKey: `lib:us-law:${s.type}`, check: "boilerplate", category: "Clause library", status: "warning", severity: "important",
        title: `${label} clause relies on US law`,
        detail:
          `It refers to "${usRef}", which only has meaning under US law` +
          (lib ? `, like the clause library's "${lib.topic}" (${lib.label}) it closely follows` : "") +
          `. In a contract under Indian law it may have no effect or the wrong one.`,
        quote: excerpt(s.text, 200), page: s.page,
        recommendation: "Replace it with an Indian-law equivalent, or delete it if it does not apply to this contract.",
        suggestion: alt ? { text: displayClauseText(alt.text), source: librarySource(alt) } : undefined,
      });
    }
    if (lib && !meantFor(lib, contractType)) {
      const alt = libraryChoice(library.filter((l) => l.topic === lib!.topic && l.id !== lib!.id), contractType);
      findings.push({
        id: `lib-context-${s.position}`, ruleKey: `lib:context:${s.type}`, check: "boilerplate", category: "Clause library", status: "warning",
        severity: importance === "high" ? "important" : "drafting",
        title: `${lib.topic}: version meant for ${validForPhrase(lib.validTypes)}`,
        detail:
          `This clause follows the clause library's "${lib.label}" version (${Math.round(libScore * 100)}% similar), which is meant for ${validForPhrase(lib.validTypes)}, not ${pluralTypeName(contractType)}.` +
          (alt ? ` For this kind of contract the library uses "${alt.label}".` : " The library has no version for this kind of contract."),
        quote: excerpt(s.text, 200), page: s.page,
        recommendation: alt ? "Check the clause suits this contract, or switch to the library's version for it." : "Check the clause suits this contract before accepting it.",
        suggestion: alt ? { text: displayClauseText(alt.text), source: librarySource(alt) } : undefined,
      });
    }

    if (s.type === "other" && repoClauses.length > 0 && repository.length >= 3 && s.text.length > 200) {
      let top = 0;
      for (const c of repoClauses) top = Math.max(top, cosine(vector, c.vector));
      for (const l of library) top = Math.max(top, cosine(vector, l.vector));
      // nothing similar in words or in meaning
      const meaning = segVec && semantic ? Math.max(bestMatch(segVec, semantic.repository, () => true)?.score ?? 0, bestMatch(segVec, semantic.library, () => true)?.score ?? 0) : 0;
      if (top < 0.2 && meaning < 0.72) {
        findings.push({
          id: `bp-unfamiliar-${s.position}`, ruleKey: "bp:unfamiliar", check: "boilerplate", category: "Unfamiliar clause", status: "warning", severity: "drafting",
          title: `Unfamiliar clause: ${s.heading}`,
          detail: "Nothing similar appears in the repository. Read it carefully: unusual clauses are where unexpected obligations tend to sit.",
          quote, page: s.page,
        });
      }
    }

    return {
      heading: s.heading,
      section: s.section,
      clauseType: s.type,
      page: s.page,
      quote,
      similarity,
      matchedDocument: best && !libraryIsReference ? { id: best.docId, title: best.docTitle } : undefined,
      library: lib
        ? { topic: lib.topic, label: lib.label, variant: lib.variant, similarity: Math.round(libScore * 100) / 100, validFor: lib.validTypes, fits: meantFor(lib, contractType) && !usRef && lib.status !== "not_for_use" }
        : undefined,
    };
  });

  // ── One-sided terms ──
  for (const r of RISKY_TERMS) {
    const hit = doc.find(r.re);
    if (!hit) continue;
    findings.push({
      id: `bp-onesided-${slug(r.title)}`, ruleKey: `bp:one-sided:${slug(r.title)}`, check: "boilerplate", category: "One-sided term", status: "issue", severity: r.severity,
      title: r.title, detail: r.detail, quote: hit.quote, page: hit.page, recommendation: r.recommendation,
    });
  }

  return {
    findings,
    clauses,
    comparedWith,
    coverage: { expected: expected.length, present, basis, basisCount: sameType.length },
  };
}

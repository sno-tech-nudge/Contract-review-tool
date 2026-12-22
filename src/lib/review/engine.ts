import type { BusinessRule } from "@prisma/client";
import { segment } from "../contracts/segment";
import type { ContractType } from "../contracts/types";
import { runBoilerplateCheck, type RepoDocument } from "../checks/boilerplate";
import { runBusinessCheck } from "../checks/business";
import { extractKeyTerms, ruleSummary } from "../checks/keyterms";
import { runLegalCheck, type LegalRuleOverride } from "../checks/legal";
import { DocText } from "../text/locate";
import { learnedClauseType, type LearnedModels } from "../learning";
import { applyLearnedTypes, embedReview, type ClauseExample } from "./semantic";
import { tryEmbedPassages } from "../embeddings";
import { applyCalibration, type Calibration } from "../learning/calibration";
import type { LibraryEntry } from "../library";
import { runCustomClauseCheck, type CustomClause } from "../library/custom";
import type { ClauseReviewNote } from "../library/review-text";
import { contractFacts } from "../checks/facts-detect";
import { runRegisterCheck } from "../checks/register";
import { runDocumentCheck } from "../checks/document";
import { understandDeal } from "./deal";
import type { RegisterRecord } from "../register/match";
import type { RegisterTypeChoice } from "../register/type";
import { isMuted, SEVERITY_ORDER, type Finding, type ReviewResult } from "./types";

// The review engine: everything a review computes, given its inputs. It reads
// nothing from the database itself (the meaning layer caches vectors, see
// embeddings/), so it can be run on its own, tested against fixtures
// (spec/), and ported as one unit. run.ts loads the inputs and saves the result.

const STATUS_ORDER = { issue: 0, warning: 1, pass: 2 } as const;

// What a review in progress shows, in order.
export const REVIEW_STAGES = [
  "Reading the contract",
  "Splitting it into clauses",
  "Comparing wording with the repository and clause library",
  "Checking the law",
  "Checking business rules",
  "Scoring the risk",
] as const;
export type ReviewStage = (typeof REVIEW_STAGES)[number];

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity)
  );
}

export type ReviewInputs = {
  pages: string[]; // the contract's text, one string per page
  contractType: ContractType; // the type to review as
  detected: { type: string; confidence: number; learned?: boolean; fromRegister?: RegisterTypeChoice }; // what detection said; fromRegister when the register decided the type
  entity: string; // nudge | delta (AIC delta) | spark | ntpl | usa, empty when not set
  factsJson: string; // facts a reviewer supplied (Document.factsJson)
  counterparty: string; // Document.counterparty
  repository: RepoDocument[];
  library: LibraryEntry[];
  clauseReviews?: ClauseReviewNote[]; // a legal reviewer's views of clause wording (ClauseReview)
  customClauses: CustomClause[];
  businessRules: BusinessRule[];
  register?: RegisterRecord[]; // the team's contract register (programme contract databases)
  disabledLegalRules: Set<string>;
  legalOverrides?: Record<string, LegalRuleOverride>; // severity and exceptions the team set on built-in rules
  calibration: Calibration;
  models: LearnedModels; // nearest-neighbour models trained on people's corrections
  clauseExamples: ClauseExample[]; // clause types people confirmed, for the meaning layer
  useMeaning: boolean; // compute embeddings; false = word matching only
  previous: ReviewResult | null; // the review's earlier result, whose AI findings are kept
  ai: ReviewResult["ai"]; // AI status for a fresh result
  onStage?: (stage: ReviewStage) => unknown;
};

export async function computeReview(input: ReviewInputs): Promise<ReviewResult> {
  const { contractType, entity, calibration, previous } = input;
  const doc = new DocText(input.pages);

  await input.onStage?.("Splitting it into clauses");
  // Clauses, then their meaning: vectors for this contract, the repository and
  // the library, and the types people confirmed for near-identical clauses.
  // Without the model (off, or it failed to load) word matching does the same job.
  let segments = segment(doc);
  const semantic = input.useMeaning
    ? await embedReview({ segments, repositoryClauses: input.repository.flatMap((d) => d.clauses), libraryClauses: input.library })
    : null;
  if (semantic) segments = await applyLearnedTypes(segments, semantic.segments, input.clauseExamples);
  else segments = segment(doc, (h, t) => learnedClauseType(h, t, input.models));

  await input.onStage?.("Comparing wording with the repository and clause library");
  const boilerplate = runBoilerplateCheck({ doc, segments, contractType, repository: input.repository, library: input.library, entity, semantic, clauseReviews: input.clauseReviews });
  // clauses the team added to the clause library for this kind of contract
  const withWording = input.customClauses.filter((c) => c.standardText);
  const standardVectors = semantic && withWording.length ? await tryEmbedPassages(withWording.map((c) => c.standardText)) : null;
  const custom = runCustomClauseCheck({
    doc,
    segments,
    contractType,
    entity,
    clauses: input.customClauses,
    semantic: semantic && standardVectors ? { segments: semantic.segments, standards: new Map(withWording.map((c, i) => [c.id, standardVectors[i]])) } : null,
  });
  boilerplate.findings.push(...custom.findings);
  boilerplate.coverage = { ...boilerplate.coverage, expected: boilerplate.coverage.expected + custom.expected, present: boilerplate.coverage.present + Math.min(custom.present, custom.expected) };

  // facts first: exceptions on legal and business rules depend on them
  const keyTerms = extractKeyTerms(doc);
  const facts = contractFacts(doc, keyTerms, input.factsJson, input.counterparty);

  // The contract register: recognise the counterparty, add the programme and
  // donor to the facts, and cross-check what the register says.
  const register = runRegisterCheck({
    doc,
    contractType,
    entity,
    counterparty: facts.facts.counterparty,
    register: input.register ?? [],
    repository: input.repository.map((d) => ({ id: d.id, title: d.title, entity: d.entity ?? "", text: d.text, fileName: d.fileName })),
  });
  if (register.context && !facts.facts.counterparty) [facts.facts.counterparty, facts.source.counterparty] = [register.context.quote ?? register.context.record.counterparty, "register"];
  if (register.donor) [facts.facts.donor, facts.source.donor] = [register.donor, "register"];
  if (register.programme) [facts.facts.programme, facts.source.programme] = [register.programme, "register"];

  // the document as a whole: defined terms, cross-references, conflicts, annexures, blanks, survival
  const whole = runDocumentCheck({
    doc,
    segments,
    counterparty: facts.facts.counterparty,
    donor: facts.facts.donor,
    register: input.register ?? [],
    matchedRecord: register.context?.record ?? null,
  });
  boilerplate.findings.push(...whole);

  await input.onStage?.("Checking the law");
  const legal = runLegalCheck(doc, contractType, input.disabledLegalRules, entity, { overrides: input.legalOverrides, facts: facts.facts });

  await input.onStage?.("Checking business rules");
  const business = runBusinessCheck(doc, segments, contractType, input.businessRules, { entity, facts: facts.facts });

  await input.onStage?.("Scoring the risk");
  // Past feedback mutes, lowers or raises checks for this contract type.
  const findings = sortFindings(applyCalibration([...boilerplate.findings, ...legal.findings, ...business.findings, ...register.findings], contractType, calibration));

  // Keep any AI findings from an earlier run of the same review.
  const previousAi = previous
    ? applyCalibration(
        previous.findings.filter((f) => f.check === "ai").map(({ learning, ...f }) => ({ ...f, severity: learning?.originalSeverity ?? f.severity })),
        contractType,
        calibration
      )
    : [];
  const keepAi = previous?.summarySource === "ai";
  // what the deal is, before any clause: our role, whose paper, funds, escalation
  const deal = understandDeal({ doc, contractType, entity, facts: facts.facts, comparedWith: boilerplate.comparedWith, findings });
  // an earlier AI run may have read our role where the wording did not show it
  if (!deal.role && previous?.deal?.role?.source === "ai") deal.role = previous.deal.role;

  return {
    contractType,
    entity,
    facts: { values: facts.facts, source: facts.source },
    detectedType: input.detected.type,
    detectedConfidence: input.detected.confidence,
    detectedLearned: input.detected.learned,
    ...(input.detected.fromRegister ? { typeFromRegister: input.detected.fromRegister } : {}),
    summary: keepAi ? previous!.summary : ruleSummary(contractType, keyTerms, findings.filter((f) => !isMuted(f))),
    summarySource: keepAi ? "ai" : "rules",
    keyTerms: keepAi && previous!.keyTerms.length ? previous!.keyTerms : keyTerms,
    findings: sortFindings([...findings, ...previousAi]),
    clauses: boilerplate.clauses,
    comparedWith: boilerplate.comparedWith,
    coverage: boilerplate.coverage,
    checksRun: { legalRules: legal.rulesRun, businessRules: business.rulesRun, repositoryDocs: input.repository.length, libraryClauses: input.library.length },
    ai: previous?.ai.status === "done" ? previous.ai : input.ai,
    ...(register.context ? { register: register.context } : {}),
    deal,
  };
}

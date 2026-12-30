import { prisma } from "../db";
import { CONTRACT_TYPE_KEYS, type ContractType } from "../contracts/types";
import { ensureStarterRules } from "../checks/business";
import { loadLegalSettings } from "../checks/legal";
import { aiEnabled, aiModel } from "../ai/provider";
import { clauseExamples, guessContractType, learnContractType, loadLearnedModels } from "../learning";
import { loadCalibration } from "../learning/calibration";
import { loadLibrary } from "../library";
import { loadCustomClauses } from "../library/custom";
import { computeReview, type ReviewInputs, type ReviewStage } from "./engine";
import { normaliseEntity } from "../contracts/entities";
import { loadRegister } from "../register";
import { typeFromRegister } from "../register/type";
import type { ClauseReviewNote } from "../library/review-text";
import { DocText } from "../text/locate";

// The counterparty a reviewer set, if any (Document.factsJson).
function readCounterparty(factsJson: string): string {
  try {
    const v = (JSON.parse(factsJson || "{}") as { counterparty?: unknown }).counterparty;
    return typeof v === "string" ? v : "";
  } catch {
    return "";
  }
}
import { readResult, riskScore, type ReviewResult } from "./types";

export { REVIEW_STAGES, sortFindings, type ReviewStage } from "./engine";

// Runs a review of a stored document and saves (or refreshes) it: loads the
// inputs from the database, hands them to the engine (engine.ts), stores the result.
export async function runReview(documentId: string, opts: { contractType?: ContractType; reviewId?: string; onStage?: (stage: ReviewStage) => Promise<unknown> } = {}) {
  await opts.onStage?.("Reading the contract");
  const document = await prisma.document.findUniqueOrThrow({ where: { id: documentId } });
  const pages = JSON.parse(document.pagesJson) as string[];
  const full = pages.join("\n\n");
  const models = await loadLearnedModels();
  const detected: ReviewInputs["detected"] = guessContractType(full, models);
  const chosen = opts.contractType && CONTRACT_TYPE_KEYS.includes(opts.contractType) ? opts.contractType : null;
  let contractType: ContractType = chosen ?? ((document.contractType as ContractType) || detected.type);
  const register = await loadRegister();

  // Detection was unsure and nobody has picked the type: the contract
  // register's record of what kind of contract this is decides it.
  const confirmed = !!chosen || (await prisma.trainingExample.count({ where: { kind: "contract_type", sourceId: documentId } })) > 0;
  if (!confirmed) {
    const fromRegister = typeFromRegister({
      fullText: full,
      flatText: new DocText(pages).flat,
      current: contractType,
      detected,
      register,
      counterparty: readCounterparty(document.factsJson) || document.counterparty,
      entity: normaliseEntity(document.entity),
    });
    if (fromRegister) {
      contractType = fromRegister.type;
      detected.fromRegister = fromRegister;
    }
  }

  if (contractType !== document.contractType) {
    await prisma.document.update({ where: { id: documentId }, data: { contractType } });
  }
  // Someone picked the type by hand: remember it so detection improves.
  if (opts.contractType && opts.contractType === contractType) {
    await learnContractType(documentId, document.title, full, contractType, detected.type);
  }

  await ensureStarterRules();
  const [repository, legalSettings, businessRules, calibration, library, customClauses, examples, existing, clauseReviews] = await Promise.all([
    prisma.document.findMany({
      where: { kind: "REPOSITORY" },
      select: { id: true, title: true, fileName: true, contractType: true, entity: true, isTemplate: true, text: true, clauses: { select: { heading: true, text: true, clauseType: true } } },
    }),
    loadLegalSettings(),
    prisma.businessRule.findMany({ orderBy: { createdAt: "asc" } }),
    loadCalibration(),
    loadLibrary(),
    loadCustomClauses(),
    clauseExamples(),
    opts.reviewId ? prisma.review.findUnique({ where: { id: opts.reviewId } }) : null,
    prisma.clauseReview.findMany({
      where: { view: { notIn: ["", "use"] }, NOT: { note: "" } },
      orderBy: { textKey: "asc" },
      select: { textKey: true, view: true, note: true, reviewer: true, clauseType: true, text: true },
    }),
  ]);
  // a review still being created has no earlier results to keep
  const previous = existing && existing.status === "COMPLETE" ? readResult(existing.resultJson) : null;

  const result = await computeReview({
    pages,
    contractType,
    detected,
    entity: normaliseEntity(document.entity),
    factsJson: document.factsJson,
    counterparty: document.counterparty,
    repository,
    library,
    clauseReviews: clauseReviews.map((r) => ({ ...r, view: r.view as ClauseReviewNote["view"] })),
    customClauses,
    businessRules,
    register,
    disabledLegalRules: legalSettings.disabled,
    legalOverrides: legalSettings.overrides,
    calibration,
    models,
    clauseExamples: examples,
    useMeaning: true,
    previous,
    ai: aiEnabled() ? { status: "pending", model: aiModel() } : { status: "off" },
    onStage: opts.onStage,
  });

  const data = { contractType, riskScore: riskScore(result.findings), resultJson: JSON.stringify(result), status: "COMPLETE", stage: "", error: "" };
  if (opts.reviewId) return prisma.review.update({ where: { id: opts.reviewId }, data });
  return prisma.review.create({ data: { ...data, documentId } });
}

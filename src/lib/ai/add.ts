import { prisma } from "../db";
import { applyCalibration, loadCalibration } from "../learning/calibration";
import { sortFindings } from "../review/engine";
import { readResult, riskScore, type ReviewResult } from "../review/types";
import { DocText } from "../text/locate";
import { aiModel, aiProvider } from "./provider";
import { aiReview } from "./review";
import { ROLE_LABEL } from "../contracts/role";
import { lensLines } from "../library/lens";
import { loadLens } from "../library/lens-load";

async function friendly(err: unknown): Promise<string> {
  if (aiProvider() === "anthropic") {
    const message = (await import("./claude")).claudeErrorMessage(err);
    if (message) return message;
  }
  if (err instanceof Error && err.name === "TimeoutError") return "The AI service took too long to answer. Try again.";
  return err instanceof Error ? err.message : "The AI review failed.";
}

// Adds the AI's summary, key terms and extra risks to a saved review, used
// by the review page and the Slack reviewer. Points whose quote is not found
// in the contract are left out and counted. The team's feedback on earlier AI
// points (by rule key) applies to the new ones, as it does on a re-run.
export async function addAiReview(reviewId: string): Promise<ReviewResult> {
  const review = await prisma.review.findUniqueOrThrow({ where: { id: reviewId }, include: { document: true } });
  const result = readResult(review.resultJson);

  try {
    const doc = new DocText(JSON.parse(review.document.pagesJson) as string[]);
    // the legal reviewer's points for the clause types this contract has
    const lens = lensLines(await loadLens(), result.clauses.map((c) => c.clauseType));
    const [ai, calibration] = await Promise.all([
      aiReview({ lens, title: review.document.title, contractType: result.contractType, entity: result.entity, text: doc.full, findings: result.findings, deal: result.deal }),
      loadCalibration(),
    ]);
    // place each quoted passage on its page
    const pageOf = (quote?: string) => {
      if (!quote) return undefined;
      const probe = quote.replace(/\s+/g, " ").toLowerCase().slice(0, 50);
      const i = doc.pages.findIndex((p) => p.replace(/\s+/g, " ").toLowerCase().includes(probe));
      return i >= 0 ? i + 1 : undefined;
    };
    result.summary = ai.summary;
    result.summarySource = "ai";
    // the AI read our role where the wording did not show it to the rules
    if (result.deal && !result.deal.role && ai.role) {
      result.deal.role = { key: ai.role.key, label: ROLE_LABEL[ai.role.key], term: "", quote: ai.role.quote, page: pageOf(ai.role.quote), source: "ai" };
    }
    // keep the rule-based key terms if none of the AI's passed the quote check
    if (ai.keyTerms.length) result.keyTerms = ai.keyTerms.map((k) => ({ ...k, page: pageOf(k.quote) }));
    const aiFindings = applyCalibration(ai.findings.map((f) => ({ ...f, page: pageOf(f.quote) })), result.contractType, calibration);
    result.findings = sortFindings([...result.findings.filter((f) => f.check !== "ai"), ...aiFindings]);
    result.ai = { status: "done", model: ai.model ?? aiModel(), discarded: ai.discarded };
  } catch (err) {
    console.error(err);
    result.ai = { status: "failed", model: aiModel(), error: await friendly(err) };
  }

  await prisma.review.update({ where: { id: reviewId }, data: { resultJson: JSON.stringify(result), riskScore: riskScore(result.findings) } });
  return result;
}

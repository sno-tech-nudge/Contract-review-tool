import { prisma } from "../db";
import { unwrapLines } from "../text/locate";
import { displayClauseText } from "./parse";
import { loadCustomClauses } from "./custom";
import { MODEL_CLAUSES } from "../checks/model-clauses";
import { CLAUSE_VIEW_LABEL, clauseTextKey, maskPersonalData, type ClauseView } from "./review-text";

export type ReviewTag = { view: string; note: string; reviewer: string };

// Everything the clause library shows, read once for the page and for its
// CSV download so the two always hold the same clauses.
export async function loadLibrary() {
  const [clauses, standards, customs, reviews] = await Promise.all([
    prisma.clause.findMany({
      // preambles and signature blocks are specific to each contract, not reusable wording
      where: { document: { kind: "REPOSITORY" }, clauseType: { notIn: ["other", "parties", "signatures"] } },
      orderBy: [{ document: { isTemplate: "desc" } }, { document: { createdAt: "desc" } }, { position: "asc" }],
      select: {
        id: true,
        heading: true,
        text: true,
        clauseType: true,
        page: true,
        document: { select: { id: true, title: true, isTemplate: true, contractType: true, entity: true } },
      },
    }),
    prisma.libraryClause.findMany({
      orderBy: [{ position: "asc" }],
      select: {
        id: true, topic: true, clauseType: true, variant: true, label: true, title: true, text: true, validFor: true, jurisdiction: true, source: true, edited: true,
        status: true, approvedBy: true, approvedOn: true, reviewNote: true,
      },
    }),
    loadCustomClauses(),
    prisma.clauseReview.findMany({ select: { textKey: true, view: true, note: true, reviewer: true } }),
  ]);
  // the legal reviewer's view of a wording, if it has one worth showing
  const byKey = new Map(reviews.map((r) => [r.textKey, r]));
  const reviewOf = (text: string): ReviewTag | null => {
    const r = byKey.get(clauseTextKey(text));
    if (!r || (!r.view && !r.note)) return null;
    return { view: r.view ? CLAUSE_VIEW_LABEL[r.view as ClauseView] ?? r.view : "", note: r.note, reviewer: r.reviewer };
  };
  const starters = Object.fromEntries(
    Object.entries(MODEL_CLAUSES).flatMap(([type, text]) => {
      const tag = text ? reviewOf(text) : null;
      return tag ? [[type, tag]] : [];
    })
  ) as Record<string, ReviewTag>;
  return {
    // wording from signed contracts, with personal and bank details masked
    clauses: clauses.map((c) => {
      const text = maskPersonalData(unwrapLines(c.text));
      return { ...c, text, review: reviewOf(text) };
    }),
    standards: standards.map((s) => ({
      ...s,
      text: displayClauseText(s.text),
      validFor: s.validFor.split(";").filter(Boolean),
      approvedOn: s.approvedOn ? s.approvedOn.toISOString().slice(0, 10) : "",
    })),
    customs,
    starters,
  };
}

export type LibraryData = Awaited<ReturnType<typeof loadLibrary>>;

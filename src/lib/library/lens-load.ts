import { prisma } from "../db";
import { buildLens, type LensTopic } from "./lens";
import type { ClauseView } from "./review-text";

export async function loadLens(): Promise<LensTopic[]> {
  const rows = await prisma.clauseReview.findMany({ where: { NOT: [{ view: "" }, { note: "" }] }, orderBy: { textKey: "asc" }, select: { clauseType: true, view: true, note: true } });
  return buildLens(rows.map((r) => ({ ...r, view: r.view as ClauseView })));
}

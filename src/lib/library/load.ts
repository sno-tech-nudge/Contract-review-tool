import { prisma } from "../db";
import { unwrapLines } from "../text/locate";
import { displayClauseText } from "./parse";
import { loadCustomClauses } from "./custom";

// Everything the clause library shows, read once for the page and for its
// CSV download so the two always hold the same clauses.
export async function loadLibrary() {
  const [clauses, standards, customs] = await Promise.all([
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
      select: { id: true, topic: true, clauseType: true, variant: true, label: true, title: true, text: true, validFor: true, jurisdiction: true, source: true, edited: true },
    }),
    loadCustomClauses(),
  ]);
  return {
    clauses: clauses.map((c) => ({ ...c, text: unwrapLines(c.text) })),
    standards: standards.map((s) => ({ ...s, text: displayClauseText(s.text), validFor: s.validFor.split(";").filter(Boolean) })),
    customs,
  };
}

export type LibraryData = Awaited<ReturnType<typeof loadLibrary>>;

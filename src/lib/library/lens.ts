import { CLAUSE_TYPE_KEYS, clauseTypeLabel, type ClauseType } from "../contracts/types";
import { maskPersonalData, type ClauseView } from "./review-text";

// The review lens: what the legal reviewer keeps asking for, clause type by
// clause type, read from the comments on reviewed wording. It is worked out
// from the stored reviews each time, so a new or corrected spreadsheet changes
// it at once. The AI review is given the points for the clause types a
// contract has, and the Learning page lists them. Pure: no database access.

export type LensRow = { clauseType: string; view: ClauseView | ""; note: string };
export type LensPoint = { note: string; count: number; view: ClauseView };
export type LensTopic = { clauseType: ClauseType; points: LensPoint[] };

export const LENS_LIMITS = { minChars: 25, perType: 5, promptChars: 8000 };

// Remarks about keeping the library tidy, or that wording is fine, say nothing
// about how to read a contract.
export const LENS_HOUSEKEEPING = /approved library|reference only|clause library|\bthe tool\b|\b(?:re|mis)-?classif|duplicate|^suitable\b|^fine\b|^ok(?:ay)?\b|^no (?:change|comment)s?\b/i;

export function lensPoint(note: string): string {
  const kept = note
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z"“(])/)
    .filter((s) => !LENS_HOUSEKEEPING.test(s))
    .join(" ");
  return kept.length >= LENS_LIMITS.minChars ? maskPersonalData(kept) : "";
}

// what to change comes before what does not suit us at all
const VIEW_RANK: Record<ClauseView, number> = { change: 0, update: 0, use: 1, not_for_use: 2 };

export function buildLens(rows: LensRow[]): LensTopic[] {
  const byType = new Map<string, Map<string, LensPoint>>();
  for (const r of rows) {
    if (!r.view || !r.note || r.clauseType === "other" || !(CLAUSE_TYPE_KEYS as string[]).includes(r.clauseType)) continue;
    const note = lensPoint(r.note);
    if (!note) continue;
    const points = byType.get(r.clauseType) ?? new Map<string, LensPoint>();
    const had = points.get(note);
    if (had) {
      had.count++;
      if (VIEW_RANK[r.view] < VIEW_RANK[had.view]) had.view = r.view;
    } else points.set(note, { note, count: 1, view: r.view });
    byType.set(r.clauseType, points);
  }
  return CLAUSE_TYPE_KEYS.filter((t) => byType.has(t)).map((t) => ({
    clauseType: t,
    points: [...byType.get(t)!.values()].sort((a, b) => VIEW_RANK[a.view] - VIEW_RANK[b.view] || b.count - a.count || a.note.localeCompare(b.note)),
  }));
}

// The points for the clause types in one contract, as lines for the AI review.
export function lensLines(lens: LensTopic[], types: Iterable<string>): string {
  const wanted = new Set(types);
  const lines: string[] = [];
  const said = new Set<string>();
  let size = 0;
  // each type's first point before any type's second, so a long contract keeps the main ones
  for (let rank = 0; rank < LENS_LIMITS.perType; rank++) {
    for (const t of lens) {
      const p = wanted.has(t.clauseType) ? t.points[rank] : undefined;
      if (!p || said.has(p.note)) continue;
      const line = `- ${clauseTypeLabel(t.clauseType)}${p.view === "not_for_use" ? " (wording we do not use)" : ""}: ${p.note}`;
      if (size + line.length > LENS_LIMITS.promptChars) return lines.join("\n");
      said.add(p.note);
      size += line.length + 1;
      lines.push(line);
    }
  }
  return lines.join("\n");
}

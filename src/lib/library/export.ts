import { CLAUSE_CATEGORIES, categoryLabel, clauseTypeLabel, contractTypeLabel } from "../contracts/types";
import { entityLabel } from "../contracts/entities";
import { MODEL_CLAUSES, MODEL_CLAUSE_SOURCE } from "../checks/model-clauses";
import { validForPhrase } from "./interpret";
import { scopePhrase } from "./custom";
import type { LibraryData, ReviewTag } from "./load";
import { LIBRARY_STATUS_LABEL, type LibraryStatus } from "./review-text";

// The clause library as one CSV: every clause with its full wording, where it
// applies and its exceptions. Pure: the route loads the data (loadLibrary).

export const LIBRARY_CSV_COLUMNS = [
  "Category",
  "Clause type",
  "Kind",
  "Topic or name",
  "Version",
  "Title",
  "Applies to",
  "Exceptions",
  "Notes",
  "Full text",
  "Source",
  "Status",
  "Approved by",
  "Approved on",
  "Legal review",
  "Legal review note",
] as const;
type Row = Record<(typeof LIBRARY_CSV_COLUMNS)[number], string>;

const typeOrder = CLAUSE_CATEGORIES.flatMap((c) => c.types as readonly string[]);
const categoryOf = (clauseType: string) => CLAUSE_CATEGORIES.find((c) => (c.types as readonly string[]).includes(clauseType))?.key ?? "";
const KIND_ORDER = ["Library: standard", "Library: alternative", "Team clause", "Starter wording", "From a contract"];
const reviewCells = (r: ReviewTag | null | undefined) => ({ "Legal review": r?.view ?? "", "Legal review note": r?.note ?? "" });
const unreviewed = { Status: "", "Approved by": "", "Approved on": "" };
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function libraryRows(data: LibraryData): Row[] {
  const rows: (Row & { order: number[] })[] = [];
  const at = (clauseType: string, kind: string, extra = 0) => {
    const cat = categoryOf(clauseType);
    const t = typeOrder.indexOf(clauseType);
    return [cat ? CLAUSE_CATEGORIES.findIndex((c) => c.key === cat) : CLAUSE_CATEGORIES.length, t < 0 ? typeOrder.length : t, KIND_ORDER.indexOf(kind), extra];
  };

  // approved versions: within a topic the alternatives are the exceptions to the standard
  const byTopic = new Map<string, LibraryData["standards"]>();
  for (const s of data.standards) byTopic.set(s.topic, [...(byTopic.get(s.topic) ?? []), s]);
  data.standards.forEach((s, i) => {
    const siblings = byTopic.get(s.topic) ?? [];
    const alternatives = siblings.filter((x) => x.variant !== "standard");
    const hasStandard = siblings.some((x) => x.variant === "standard");
    const kind = s.variant === "standard" ? "Library: standard" : "Library: alternative";
    const exceptions =
      s.variant === "standard"
        ? alternatives.length
          ? `Use an alternative version instead when: ${alternatives.map((a) => a.label).join("; ")}`
          : ""
        : `Use this version${hasStandard ? " instead of the standard one" : ""} only when: ${s.label}`;
    const notes = [s.jurisdiction === "us" ? "Written for US law: adapt it before using it in an Indian contract" : "", s.edited ? "Clause type or contract types corrected by the team" : ""];
    rows.push({
      Category: categoryLabel(categoryOf(s.clauseType)),
      "Clause type": clauseTypeLabel(s.clauseType),
      Kind: kind,
      "Topic or name": s.topic,
      Version: s.label,
      Title: s.title,
      "Applies to": sentence(validForPhrase(s.validFor)),
      Exceptions: exceptions,
      Notes: notes.filter(Boolean).join(". "),
      "Full text": s.text,
      Source: s.source,
      Status: LIBRARY_STATUS_LABEL[s.status as LibraryStatus] ?? s.status,
      "Approved by": s.approvedBy,
      "Approved on": s.approvedOn,
      "Legal review": "",
      "Legal review note": s.reviewNote,
      order: at(s.clauseType, kind, i),
    });
  });

  // clauses the team defined: they belong to a category, not a clause type
  data.customs.forEach((c, i) => {
    const exceptions = [
      !c.required ? "Optional: a contract without it is not flagged" : "",
      !c.enabled ? "Switched off: reviews do not check it" : "",
    ];
    const cat = CLAUSE_CATEGORIES.findIndex((x) => x.key === c.category);
    rows.push({
      Category: categoryLabel(c.category),
      "Clause type": "Team clause",
      Kind: "Team clause",
      "Topic or name": c.name,
      Version: "",
      Title: "",
      "Applies to": sentence(scopePhrase(c)),
      Exceptions: exceptions.filter(Boolean).join(". "),
      Notes: [c.description ? `Must cover: ${c.description}` : "", c.required ? `Missing it is a ${c.severity} issue` : "", c.phrases.length ? `Recognised by: ${c.phrases.join("; ")}` : ""].filter(Boolean).join(". "),
      "Full text": c.standardText,
      Source: c.createdBy ? `Added by ${c.createdBy}` : "Added by the team",
      ...unreviewed,
      ...reviewCells(null),
      order: [cat < 0 ? CLAUSE_CATEGORIES.length : cat, typeOrder.length, KIND_ORDER.indexOf("Team clause"), i],
    });
  });

  // the starter wording shown for a clause type
  for (const [clauseType, text] of Object.entries(MODEL_CLAUSES)) {
    if (!text) continue;
    rows.push({
      Category: categoryLabel(categoryOf(clauseType)),
      "Clause type": clauseTypeLabel(clauseType),
      Kind: "Starter wording",
      "Topic or name": clauseTypeLabel(clauseType),
      Version: "",
      Title: "",
      "Applies to": "Any contract",
      Exceptions: "",
      Notes: "Used as the suggested wording until the library or repository has an approved version",
      "Full text": text,
      Source: MODEL_CLAUSE_SOURCE,
      ...unreviewed,
      ...reviewCells(data.starters[clauseType]),
      order: at(clauseType, "Starter wording"),
    });
  }

  // how the clause was drafted in past contracts in the repository
  data.clauses.forEach((c, i) => {
    const doc = c.document;
    rows.push({
      Category: categoryLabel(categoryOf(c.clauseType)),
      "Clause type": clauseTypeLabel(c.clauseType),
      Kind: "From a contract",
      "Topic or name": c.heading,
      Version: "",
      Title: "",
      "Applies to": `${contractTypeLabel(doc.contractType)}${doc.entity ? `, ${entityLabel(doc.entity)}` : ""}`,
      Exceptions: "",
      Notes: doc.isTemplate ? "From an approved template" : "",
      "Full text": c.text,
      Source: `${doc.title}, p.${c.page}`,
      ...unreviewed,
      ...reviewCells(c.review),
      order: at(c.clauseType, "From a contract", i),
    });
  });

  rows.sort((a, b) => {
    for (let k = 0; k < a.order.length; k++) if (a.order[k] !== b.order[k]) return a.order[k] - b.order[k];
    return 0;
  });
  return rows.map(({ order: _order, ...row }) => row);
}

// RFC 4180 quoting, CRLF line ends and a byte-order mark so Excel reads UTF-8
// (₹, curly quotes). A cell that starts like a formula gets a leading
// apostrophe so a spreadsheet shows it as text instead of running it.
function cell(value: string): string {
  const v = /^[=+@]|^-(?!\s)/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function libraryCsv(data: LibraryData): string {
  const lines = [LIBRARY_CSV_COLUMNS.map(cell).join(","), ...libraryRows(data).map((r) => LIBRARY_CSV_COLUMNS.map((c) => cell(r[c] ?? "")).join(","))];
  return `﻿${lines.join("\r\n")}\r\n`;
}

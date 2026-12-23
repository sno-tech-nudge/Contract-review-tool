import JSZip from "jszip";
import { randomUUID } from "node:crypto";
import { prisma } from "../db";
import { logLearning } from "../learning";
import { IngestError } from "../contracts/ingest";
import { parseCsv } from "../register/csv";
import { interpretClause, joinTypes } from "./interpret";
import { displayClauseText } from "./parse";
import { clauseTextKey, offerable, readView, type ClauseView, type LibraryStatus } from "./review-text";

// Imports a legal reviewer's copy of the clause library download (.xlsx, or
// one sheet of it saved as .csv): a
// view and comment per clause, which become ClauseReview rows keyed by the
// wording, set the status of library versions, and (from a "Clauses to add"
// sheet) new draft wording. The wording lives only in the database.

type Row = Record<string, string>;
type Sheet = { name: string; rows: string[][] };

const decode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
const textRuns = (xml: string) => [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decode(t[1])).join("");
const colIndex = (ref: string) => [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

// A CSV saved from Excel is UTF-8 (often with a byte order mark) or, from
// older versions, Windows-1252.
function csvText(buffer: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

const isZip = (b: Buffer) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

async function readSheets(buffer: Buffer): Promise<Sheet[]> {
  if (!isZip(buffer)) return [{ name: "CSV", rows: parseCsv(csvText(buffer)) }];
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new IngestError("This is not an Excel workbook (.xlsx) or a CSV file.");
  }
  const shared = [...((await zip.file("xl/sharedStrings.xml")?.async("string")) ?? "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textRuns(m[1]));
  const workbook = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
  const targets = new Map([...rels.matchAll(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2].replace(/^\/?(xl\/)?/, "xl/")]));
  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"/g)) {
    const path = targets.get(m[2]);
    const xml = path ? await zip.file(path)?.async("string") : undefined;
    if (!xml) continue;
    const rows: string[][] = [];
    for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const row: string[] = [];
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const type = /t="(\w+)"/.exec(c[2])?.[1];
        const body = c[3] ?? "";
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        row[colIndex(c[1])] = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? textRuns(body) : v != null ? decode(v) : "";
      }
      rows.push(Array.from(row, (x) => x ?? ""));
    }
    sheets.push({ name: decode(m[1]), rows });
  }
  return sheets;
}

// The rows of a sheet as records keyed by its header row: the first row that
// has every one of the wanted headers.
function table(sheet: Sheet, wanted: RegExp[]): { header: string[]; rows: Row[] } | null {
  const at = sheet.rows.findIndex((r) => wanted.every((w) => r.some((c) => w.test(c.trim()))));
  if (at < 0) return null;
  const header = sheet.rows[at].map((c) => c.trim());
  const rows = sheet.rows.slice(at + 1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
  return { header, rows: rows.filter((r) => Object.values(r).some(Boolean)) };
}
const column = (header: string[], re: RegExp) => header.find((h) => re.test(h)) ?? "";
const nameIn = (h: string) => /\(([^)]+)\)/.exec(h)?.[1]?.trim() ?? "";

export type ParsedReview = {
  reviews: { text: string; kind: string; view: ClauseView | ""; severity: string; note: string; issues: string; reviewer: string }[];
  additions: { name: string; useIn: string; why: string; text: string; priority: string }[];
  withoutView: boolean; // a clause list with no view column: the plain library download, not a review
};

export async function parseReviewWorkbook(buffer: Buffer): Promise<ParsedReview> {
  const sheets = await readSheets(buffer);
  const reviews: ParsedReview["reviews"] = [];
  const additions: ParsedReview["additions"] = [];
  let withoutView = false;
  for (const sheet of sheets) {
    const lib = table(sheet, [/^full text$/i, /view/i]);
    if (lib) {
      const { header } = lib;
      const viewCol = column(header, /\bview\b/i);
      const noteCol = column(header, /^cs comments|^legal comments|^comments/i) || column(header, /comment/i);
      const issuesCol = column(header, /^review comments/i);
      const reviewer = nameIn(noteCol) || nameIn(viewCol) || nameIn(issuesCol);
      for (const r of lib.rows) {
        const text = r[column(header, /^full text$/i)] ?? "";
        if (!text) continue;
        reviews.push({
          text,
          kind: r[column(header, /^kind$/i)] ?? "",
          view: readView(r[viewCol] ?? ""),
          severity: (r[column(header, /severity/i)] ?? "").toLowerCase(),
          note: noteCol && noteCol !== issuesCol ? r[noteCol] ?? "" : "",
          issues: issuesCol ? r[issuesCol] ?? "" : "",
          reviewer,
        });
      }
      continue;
    }
    if (table(sheet, [/^full text$/i])) withoutView = true;
    const add = table(sheet, [/^clause$/i, /starter wording|suggested wording/i]);
    if (add) {
      const { header } = add;
      for (const r of add.rows) {
        const text = r[column(header, /wording/i)] ?? "";
        const name = r[column(header, /^clause$/i)] ?? "";
        if (!text || !name) continue;
        additions.push({ name, text, useIn: r[column(header, /^use in/i)] ?? "", why: r[column(header, /^why/i)] ?? "", priority: r[column(header, /priority/i)] ?? "" });
      }
    }
  }
  return { reviews, additions, withoutView: withoutView && !reviews.length };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
// a later row about the same wording wins only when it says more
const rank = (r: { view: string; note: string }) => (r.view ? 2 : 0) + (r.note ? 1 : 0);

export async function importClauseReview(parsed: ParsedReview, source: string, importedBy: string) {
  if (!parsed.reviews.length && !parsed.additions.length) {
    if (parsed.withoutView)
      throw new IngestError('This is the clause library download without a reviewer\'s views. Add a "View" column (Use as is, Use with changes, Not for NLF use) and a comments column, then import it again.');
    throw new IngestError('This workbook has no reviewed clauses: it needs a sheet with "Full text" and a view column (as in the clause library download with a reviewer\'s view added), or a "Clauses to add" sheet.');
  }
  const now = new Date();
  // one review per wording
  const byKey = new Map<string, ParsedReview["reviews"][number]>();
  for (const r of parsed.reviews) {
    const key = clauseTextKey(r.text);
    const had = byKey.get(key);
    if (!had || rank(r) > rank(had)) byKey.set(key, r);
  }
  // A full review has a couple of thousand rows. One statement per 500 rows:
  // a round trip per row ran past the 300-second limit on the hosted database.
  const at = now.toISOString().replace("Z", "");
  const entries = [...byKey];
  for (let i = 0; i < entries.length; i += 500) {
    const part = entries.slice(i, i + 500);
    const col = (f: (r: ParsedReview["reviews"][number]) => string) => part.map(([, r]) => f(r));
    await prisma.$executeRaw`
      INSERT INTO "ClauseReview" ("id", "textKey", "view", "severity", "note", "issues", "reviewer", "reviewedOn", "source", "updatedAt")
      SELECT r.id, r.k, r.v, r.s, r.n, r.i, r.rv, ${at}::timestamp(3), ${source}, ${at}::timestamp(3)
      FROM unnest(${part.map(() => randomUUID())}::text[], ${part.map(([k]) => k)}::text[], ${col((r) => r.view)}::text[], ${col((r) => r.severity)}::text[],
                  ${col((r) => r.note)}::text[], ${col((r) => r.issues)}::text[], ${col((r) => r.reviewer)}::text[]) AS r(id, k, v, s, n, i, rv)
      ON CONFLICT ("textKey") DO UPDATE SET "view" = EXCLUDED."view", "severity" = EXCLUDED."severity", "note" = EXCLUDED."note", "issues" = EXCLUDED."issues",
        "reviewer" = EXCLUDED."reviewer", "reviewedOn" = EXCLUDED."reviewedOn", "source" = EXCLUDED."source", "updatedAt" = EXCLUDED."updatedAt"`;
  }

  // library versions take the reviewer's view as their status
  const counts = { approved: 0, reference: 0, not_for_use: 0, usLaw: 0 };
  const library = await prisma.libraryClause.findMany({ select: { id: true, text: true, status: true, jurisdiction: true, reviewNote: true, approvedBy: true } });
  const changes: { id: string; status: string; note: string; by: string; on: string; jurisdiction: string }[] = [];
  for (const l of library) {
    const r = byKey.get(clauseTextKey(displayClauseText(l.text)));
    if (!r?.view) continue;
    const status = r.view === "use" ? "approved" : r.view === "not_for_use" ? "not_for_use" : "reference";
    const usLaw = /US-law wording|US law|United States/i.test(r.issues) && l.jurisdiction !== "us";
    const by = status === "approved" ? r.reviewer || importedBy : "";
    counts[status]++;
    if (usLaw) counts.usLaw++;
    // unchanged versions keep their approval date
    if (l.status === status && l.reviewNote === r.note && l.approvedBy === by && !usLaw) continue;
    changes.push({ id: l.id, status, note: r.note, by, on: status === "approved" ? at : "", jurisdiction: usLaw ? "us" : l.jurisdiction });
  }
  for (let i = 0; i < changes.length; i += 500) {
    const part = changes.slice(i, i + 500);
    await prisma.$executeRaw`
      UPDATE "LibraryClause" AS l SET "status" = c.status, "reviewNote" = c.note, "approvedBy" = c.who,
        "approvedOn" = NULLIF(c.since, '')::timestamp(3), "jurisdiction" = c.j, "updatedAt" = ${at}::timestamp(3)
      FROM unnest(${part.map((c) => c.id)}::text[], ${part.map((c) => c.status)}::text[], ${part.map((c) => c.note)}::text[], ${part.map((c) => c.by)}::text[],
                  ${part.map((c) => c.on)}::text[], ${part.map((c) => c.jurisdiction)}::text[]) AS c(id, status, note, who, since, j)
      WHERE l."id" = c.id`;
  }

  // new wording the reviewer proposes: drafts until someone approves them
  let position = await prisma.libraryClause.count();
  let added = 0;
  for (const a of parsed.additions) {
    const key = `review|${slug(a.name)}`;
    const read = interpretClause({ topic: a.name, label: a.useIn, title: a.name, text: a.text });
    const note = [a.why && `Why: ${a.why}`, a.priority && `Priority: ${a.priority}`].filter(Boolean).join(" ");
    const wording = { topic: a.name, variant: "standard", label: a.useIn || "Any contract", title: a.name, text: a.text, source, reviewNote: note };
    const existing = await prisma.libraryClause.findUnique({ where: { key } });
    if (existing) {
      // an approved version stays approved; a person's corrections stay
      await prisma.libraryClause.update({
        where: { key },
        data: existing.edited ? wording : { ...wording, clauseType: read.clauseType, validFor: joinTypes(read.validFor) },
      });
    } else {
      await prisma.libraryClause.create({
        data: { key, ...wording, clauseType: read.clauseType, validFor: joinTypes(read.validFor), jurisdiction: read.jurisdiction, status: "draft", position: position++ },
      });
      added++;
    }
  }

  const viewed = [...byKey.values()].filter((r) => r.view).length;
  await logLearning(
    "library",
    `Read a legal review of ${byKey.size} clause wording${byKey.size === 1 ? "" : "s"} from "${source}" (${viewed} with a view). ` +
      `Library versions: ${counts.approved} approved, ${counts.reference} need changes, ${counts.not_for_use} not for our use` +
      (counts.usLaw ? `, ${counts.usLaw} newly flagged as US law` : "") +
      `. ${parsed.additions.length ? `${added} new draft clause${added === 1 ? "" : "s"} to approve. ` : ""}` +
      "Only approved and draft versions are offered as wording now, and reviews show the reviewer's note when a contract reuses reviewed wording."
  );
  return { reviewed: byKey.size, viewed, ...counts, added, additions: parsed.additions.length };
}

// Someone approves a library version (or takes the approval back).
export async function setLibraryStatus(id: string, status: string, by: string) {
  const before = await prisma.libraryClause.findUnique({ where: { id }, select: { status: true, title: true, topic: true } });
  const updated = await prisma.libraryClause.update({
    where: { id },
    data: { status, approvedBy: status === "approved" ? by : "", approvedOn: status === "approved" ? new Date() : null },
  });
  if (before && before.status !== status) {
    const words: Record<LibraryStatus, string> = { approved: "approved", draft: "a draft to approve", reference: "reference only", not_for_use: "not for our use" };
    const label = (v: string) => words[v as LibraryStatus] ?? v;
    await logLearning(
      "library",
      `Changed "${before.title || before.topic}" in the clause library from ${label(before.status)} to ${label(status)}. ` +
        (offerable(status) ? "Reviews now offer this wording." : "Reviews no longer offer this wording.")
    );
  }
  return updated;
}

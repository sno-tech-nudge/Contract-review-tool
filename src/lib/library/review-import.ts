import JSZip from "jszip";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { MODEL_CLAUSES } from "../checks/model-clauses";
import { CLAUSE_TYPE_KEYS, clauseTypeLabel, type ClauseType } from "../contracts/types";
import { logLearning } from "../learning";
import { librarySlug, syncTrainingExamples } from ".";
import { loadLens } from "./lens-load";
import { IngestError } from "../contracts/ingest";
import { parseCsv } from "../register/csv";
import { interpretClause, joinTypes, readValidFor, splitTypes } from "./interpret";
import { displayClauseText } from "./parse";
import { clauseTextKey, maskPersonalData, offerable, readView, type ClauseView, type LibraryStatus } from "./review-text";

// Imports a clause spreadsheet in the format of the clause library download
// (.xlsx, or one sheet of it saved as .csv), with or without a legal
// reviewer's view and comment per clause. Clauses the library does not have
// are added; views and comments become ClauseReview rows keyed by the wording,
// set the status of library versions and refresh the review lens (lens.ts);
// a "Clauses to add" sheet gives new draft wording. The wording lives only in the database.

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

// One clause of the sheet. The columns are those of the clause library
// download; a list typed by hand may have only some of them.
export type SheetClause = {
  text: string;
  kind: string;
  view: ClauseView | "";
  severity: string;
  note: string;
  issues: string;
  reviewer: string;
  clauseType: ClauseType | ""; // empty when the column is missing or not one of ours
  topic: string;
  version: string;
  title: string;
  appliesTo: string;
  notes: string;
  source: string;
  status: LibraryStatus | "";
  approvedBy: string;
};

export type ParsedReview = {
  reviews: SheetClause[];
  additions: { name: string; useIn: string; why: string; text: string; priority: string }[];
};

const FULL_TEXT = /^(full text|clause text|full clause text|clause wording|wording)$/i;
const TYPE_BY_LABEL = new Map(CLAUSE_TYPE_KEYS.flatMap((k) => [[clauseTypeLabel(k).toLowerCase(), k], [k.toLowerCase(), k]] as [string, ClauseType][]));

function readStatus(cell: string): LibraryStatus | "" {
  const v = cell.trim().toLowerCase();
  if (/^approved/.test(v)) return "approved";
  if (/^draft/.test(v)) return "draft";
  if (/^reference/.test(v)) return "reference";
  return /^not for/.test(v) ? "not_for_use" : "";
}

export async function parseReviewWorkbook(buffer: Buffer): Promise<ParsedReview> {
  const sheets = await readSheets(buffer);
  const reviews: SheetClause[] = [];
  const additions: ParsedReview["additions"] = [];
  for (const sheet of sheets) {
    const lib = table(sheet, [FULL_TEXT]);
    if (lib) {
      const { header } = lib;
      const col = (re: RegExp) => column(header, re);
      const viewCol = col(/\bview\b/i);
      const downloadView = col(/^legal review$/i); // the view the download itself carries
      const downloadNote = col(/^legal review note$/i);
      const noteCol = col(/^cs comments|^legal comments|^comments/i) || col(/comment/i);
      const issuesCol = col(/^review comments/i);
      const reviewer = nameIn(noteCol) || nameIn(viewCol) || nameIn(issuesCol);
      const cols = {
        text: col(FULL_TEXT),
        kind: col(/^kind$/i),
        severity: col(/severity/i),
        type: col(/^clause type$/i),
        topic: col(/^(topic or name|topic|clause name|clause|name)$/i),
        version: col(/^version$/i),
        title: col(/^(clause )?title$/i),
        appliesTo: col(/^applies to$/i),
        notes: col(/^notes$/i),
        source: col(/^source$/i),
        status: col(/^status$/i),
        approvedBy: col(/^approved by$/i),
      };
      for (const r of lib.rows) {
        const get = (h: string) => (h ? r[h] ?? "" : "");
        // a spreadsheet writes text that starts like a formula with an apostrophe
        const text = get(cols.text).replace(/^'(?=[=+@-])/, "");
        if (!text) continue;
        reviews.push({
          text,
          kind: get(cols.kind),
          view: readView(get(viewCol)) || readView(get(downloadView)),
          severity: get(cols.severity).toLowerCase(),
          note: (noteCol !== issuesCol ? get(noteCol) : "") || get(downloadNote),
          issues: get(issuesCol),
          reviewer,
          clauseType: TYPE_BY_LABEL.get(get(cols.type).toLowerCase()) ?? "",
          topic: get(cols.topic),
          version: get(cols.version),
          title: get(cols.title),
          appliesTo: get(cols.appliesTo),
          notes: get(cols.notes),
          source: get(cols.source),
          status: readStatus(get(cols.status)),
          approvedBy: get(cols.approvedBy),
        });
      }
      continue;
    }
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
  return { reviews, additions };
}

// a later row about the same wording wins only when it says more
const rank = (r: { view: string; note: string; issues: string }) => (r.view ? 4 : 0) + (r.note ? 2 : 0) + (r.issues ? 1 : 0);

const STATUS_OF_VIEW: Record<ClauseView, Exclude<LibraryStatus, "draft">> = { use: "approved", change: "reference", update: "reference", not_for_use: "not_for_use" };
// a row of a few words is a heading whose clause went missing
const MIN_WORDING = 40;
// Rows that are clauses of the library, not wording quoted from a contract, a
// starter or a clause the team defined. A list with no "Kind" column is one.
const isLibraryRow = (r: SheetClause) => !r.kind || /^(library|approved)\b/i.test(r.kind);
const variantOf = (r: SheetClause) => (/alternative/i.test(r.kind) ? "alternative" : "standard");
const statusOf = (r: SheetClause): LibraryStatus => (r.view ? STATUS_OF_VIEW[r.view] : r.status || "draft");

export async function importClauseReview(parsed: ParsedReview, source: string, importedBy: string) {
  if (!parsed.reviews.length && !parsed.additions.length) {
    throw new IngestError('This spreadsheet has no clauses: it needs a sheet with a "Full text" column (as in the clause library download, with or without a reviewer\'s view and comments), or a "Clauses to add" sheet.');
  }
  const now = new Date();
  // one review per wording
  const byKey = new Map<string, SheetClause>();
  for (const r of parsed.reviews) {
    const key = clauseTextKey(r.text);
    const had = byKey.get(key);
    if (!had || rank(r) > rank(had)) byKey.set(key, r);
  }
  // A full review has a couple of thousand rows. One statement per 500 rows:
  // a round trip per row ran past the 300-second limit on the hosted database.
  const at = now.toISOString().replace("Z", "");
  // a row with no view or comment says nothing, and must not clear an earlier one
  const entries = [...byKey].filter(([, r]) => rank(r) > 0);
  for (let i = 0; i < entries.length; i += 500) {
    const part = entries.slice(i, i + 500);
    const col = (f: (r: SheetClause) => string) => part.map(([, r]) => f(r));
    await prisma.$executeRaw`
      INSERT INTO "ClauseReview" ("id", "textKey", "view", "severity", "note", "issues", "reviewer", "clauseType", "text", "reviewedOn", "source", "updatedAt")
      SELECT r.id, r.k, r.v, r.s, r.n, r.i, r.rv, r.t, r.w, ${at}::timestamp(3), ${source}, ${at}::timestamp(3)
      FROM unnest(${part.map(() => randomUUID())}::text[], ${part.map(([k]) => k)}::text[], ${col((r) => r.view)}::text[], ${col((r) => r.severity)}::text[],
                  ${col((r) => r.note)}::text[], ${col((r) => r.issues)}::text[], ${col((r) => r.reviewer)}::text[],
                  ${col((r) => r.clauseType)}::text[], ${col((r) => maskPersonalData(r.text))}::text[]) AS r(id, k, v, s, n, i, rv, t, w)
      ON CONFLICT ("textKey") DO UPDATE SET "view" = EXCLUDED."view", "severity" = EXCLUDED."severity", "note" = EXCLUDED."note", "issues" = EXCLUDED."issues",
        "reviewer" = EXCLUDED."reviewer", "clauseType" = EXCLUDED."clauseType", "text" = EXCLUDED."text", "reviewedOn" = EXCLUDED."reviewedOn", "source" = EXCLUDED."source", "updatedAt" = EXCLUDED."updatedAt"`;
  }

  // library versions take the reviewer's view as their status
  const counts = { approved: 0, reference: 0, not_for_use: 0, usLaw: 0 };
  const library = await prisma.libraryClause.findMany({ select: { id: true, key: true, topic: true, title: true, text: true, clauseType: true, validFor: true, edited: true, status: true, jurisdiction: true, reviewNote: true, approvedBy: true } });
  const retyped: { id: string; topic: string; title: string; text: string; clauseType: string; validFor: string }[] = [];
  const changes: { id: string; status: string; note: string; by: string; on: string; jurisdiction: string }[] = [];
  for (const l of library) {
    const r = byKey.get(clauseTextKey(displayClauseText(l.text)));
    if (!r) continue;
    // the reviewer corrected what the clause is, or where it applies, in the
    // sheet; a correction made in the tool itself stays
    if (rank(r) > 0 && isLibraryRow(r) && !l.edited) {
      const clauseType = r.clauseType || l.clauseType;
      const applies = readValidFor(r.appliesTo);
      const validFor = applies ? joinTypes(applies) : l.validFor;
      if (clauseType !== l.clauseType || [...splitTypes(validFor)].sort().join() !== [...splitTypes(l.validFor)].sort().join()) retyped.push({ ...l, clauseType, validFor });
    }
    if (!r.view) continue;
    const status = STATUS_OF_VIEW[r.view];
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

  for (const l of retyped) await prisma.libraryClause.update({ where: { id: l.id }, data: { clauseType: l.clauseType, validFor: l.validFor, edited: true } });
  await syncTrainingExamples(retyped);

  // clauses of the sheet the library does not have yet
  let position = await prisma.libraryClause.count();
  const fresh = await addSheetClauses([...byKey], library, { source, importedBy, now, position });
  position += fresh.created;
  for (const st of fresh.statuses) if (st !== "draft") counts[st]++;

  // new wording the reviewer proposes: drafts until someone approves them
  let added = 0;
  const proposed: { id: string; topic: string; title: string; text: string; clauseType: string }[] = [];
  for (const a of parsed.additions) {
    const key = `review|${librarySlug(a.name)}`;
    const read = interpretClause({ topic: a.name, label: a.useIn, title: a.name, text: a.text });
    const note = [a.why && `Why: ${a.why}`, a.priority && `Priority: ${a.priority}`].filter(Boolean).join(" ");
    const wording = { topic: a.name, variant: "standard", label: a.useIn || "Any contract", title: a.name, text: a.text, source, reviewNote: note };
    const existing = await prisma.libraryClause.findUnique({ where: { key } });
    if (existing) {
      // an approved version stays approved; a person's corrections stay
      proposed.push(
        await prisma.libraryClause.update({
          where: { key },
          data: existing.edited ? wording : { ...wording, clauseType: read.clauseType, validFor: joinTypes(read.validFor) },
        })
      );
    } else {
      proposed.push(
        await prisma.libraryClause.create({
          data: { key, ...wording, clauseType: read.clauseType, validFor: joinTypes(read.validFor), jurisdiction: read.jurisdiction, status: "draft", position: position++ },
        })
      );
      added++;
    }
  }
  // contract clauses worded like them are now recognised as the same kind
  await syncTrainingExamples(proposed);

  const lens = await loadLens();
  const points = lens.reduce((n, t) => n + t.points.length, 0);

  const viewed = [...byKey.values()].filter((r) => r.view).length;
  const learned = [
    fresh.created && `added ${fresh.created} clause${fresh.created === 1 ? "" : "s"} to the library`,
    fresh.updated && `updated the wording of ${fresh.updated}`,
    retyped.length && `took ${retyped.length} correction${retyped.length === 1 ? "" : "s"} to what a clause is or where it applies`,
  ].filter(Boolean);
  if (learned.length) await logLearning("library", `From "${source}": ${learned.join(", ")}. Contract clauses worded like them are now recognised.`);
  if (entries.length || parsed.additions.length) await logLearning(
    "library",
    `Read a legal review of ${entries.length} clause wording${entries.length === 1 ? "" : "s"} from "${source}" (${viewed} with a view). ` +
      `Library versions: ${counts.approved} approved, ${counts.reference} need changes, ${counts.not_for_use} not for our use` +
      (counts.usLaw ? `, ${counts.usLaw} newly flagged as US law` : "") +
      `. ${parsed.additions.length ? `${added} new draft clause${added === 1 ? "" : "s"} to approve. ` : ""}` +
      "Only approved and draft versions are offered as wording now, and reviews show the reviewer's note when a contract reuses reviewed wording." +
      (points ? ` The review lens now holds ${points} point${points === 1 ? "" : "s"} across ${lens.length} clause type${lens.length === 1 ? "" : "s"}.` : "")
  );
  return { reviewed: entries.length, viewed, ...counts, added, additions: parsed.additions.length, clausesAdded: fresh.created, clausesUpdated: fresh.updated, corrected: retyped.length, lens: points };
}

type LibraryRow = { id: string; key: string; text: string };

// Adds the sheet's library clauses whose wording is not in the library. A row
// naming a version the library has, with new wording, replaces the old wording
// (unless the old wording is in the sheet as well); its status follows the
// reviewer's view, so without one it goes back to being a draft.
async function addSheetClauses(rows: [string, SheetClause][], library: LibraryRow[], opts: { source: string; importedBy: string; now: Date; position: number }) {
  const inSheet = new Set(rows.map(([k]) => k));
  const keyOf = new Map(library.map((l) => [l.key, { id: l.id, textKey: clauseTextKey(displayClauseText(l.text)) }]));
  const customs = await prisma.customClause.findMany({ select: { standardText: true } });
  const known = new Set([...[...keyOf.values()].map((l) => l.textKey), ...Object.values(MODEL_CLAUSES).map((t) => clauseTextKey(t ?? "")), ...customs.map((c) => clauseTextKey(c.standardText))]);
  let position = opts.position;
  const create: (Prisma.LibraryClauseCreateManyInput & { id: string; topic: string; title: string; text: string; clauseType: string })[] = [];
  const updated: typeof create = [];
  for (const [textKey, r] of rows) {
    if (!isLibraryRow(r) || known.has(textKey) || r.text.length < MIN_WORDING) continue;
    known.add(textKey);
    const text = maskPersonalData(r.text);
    const topic = (r.topic || r.title || (r.clauseType ? clauseTypeLabel(r.clauseType) : text.split(/\s+/).slice(0, 8).join(" "))).slice(0, 160);
    const variant = variantOf(r);
    const label = r.version || (variant === "standard" ? "Standard" : "Alternative");
    const read = interpretClause({ topic, label, title: r.title, text });
    const status = statusOf(r);
    const applies = readValidFor(r.appliesTo);
    const data = {
      topic,
      variant,
      label,
      title: r.title,
      text,
      source: r.source || opts.source,
      clauseType: r.clauseType || read.clauseType,
      validFor: joinTypes(applies ?? read.validFor),
      jurisdiction: /written for US law/i.test(r.notes) || /US-law wording/i.test(r.issues) ? "us" : read.jurisdiction,
      status,
      reviewNote: r.note,
      approvedBy: status === "approved" ? r.approvedBy || r.reviewer || opts.importedBy : "",
      approvedOn: status === "approved" ? opts.now : null,
    };
    const base = `${librarySlug(topic)}|${variant}|${librarySlug(label)}`;
    const same = keyOf.get(base);
    if (same?.id && !inSheet.has(same.textKey)) {
      // an approval in the sheet was given to the old wording
      const changed = r.view ? data : { ...data, status: "draft", approvedBy: "", approvedOn: null };
      updated.push({ id: same.id, key: base, ...changed });
      keyOf.set(base, { id: "", textKey });
      continue;
    }
    let key = base;
    for (let n = 2; keyOf.has(key); n++) key = `${base}-${n}`;
    keyOf.set(key, { id: "", textKey });
    create.push({ id: randomUUID(), key, ...data, position: position++ });
  }
  for (let i = 0; i < create.length; i += 500) await prisma.libraryClause.createMany({ data: create.slice(i, i + 500) });
  for (const { id, key: _key, ...data } of updated) await prisma.libraryClause.update({ where: { id }, data });
  await syncTrainingExamples([...create, ...updated]);
  return { created: create.length, updated: updated.length, statuses: [...create, ...updated].map((c) => c.status as LibraryStatus) };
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

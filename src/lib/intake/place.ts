import { prisma } from "../db";
import { ingestFile, IngestError } from "../contracts/ingest";
import { importLibrary } from "../library";
import { parseClauseLibrary } from "../library/parse";
import { importClauseReview, parseReviewWorkbook } from "../library/review-import";
import { deleteFile } from "../storage";
import { recogniseContract } from "./recognise";
import type { ContractUpload } from "../api";

// Decides where one file from a folder belongs, and puts it there:
//   a clause spreadsheet            the clause library, with its views and comments
//   a clause library PDF            the clause library
//   a contract (PDF, Word, text)    the repository
//   anything else, or a copy        left out, with the reason
// The type and entity of a contract are detected and never learned from: a
// person has not confirmed them.

export type IntakeResult =
  | { placed: "repository"; id: string; title: string; contractType: string; entity: string; detail: string }
  | { placed: "library"; detail: string }
  | { placed: "duplicate"; id: string; title: string; detail: string }
  | { placed: "skipped"; detail: string; canForce: boolean };

class NotPlaced extends Error {
  constructor(readonly result: IntakeResult) {
    super("not placed");
  }
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function describeImport(r: Awaited<ReturnType<typeof importClauseReview>>): string {
  const parts = [
    r.clausesAdded + r.added ? `${many(r.clausesAdded + r.added, "clause")} added` : "",
    r.clausesUpdated ? `${many(r.clausesUpdated, "clause")} reworded` : "",
    r.corrected ? `${many(r.corrected, "correction")} learned` : "",
    r.reviewed ? `${many(r.reviewed, "wording")} with a view or comment read` : "",
  ].filter(Boolean);
  if (!parts.length) return "Every clause in this file is already in the library";
  return `${parts.join(", ")}${r.reviewed && r.lens ? `; the review lens now holds ${many(r.lens, "point")}` : ""}`;
}

// The innermost folder a file sat in, kept as a tag so the folder's order is not lost.
export function folderTag(path: string): string {
  const folders = path.split("/").slice(1, -1);
  return (folders.pop() ?? "").replace(/;/g, ",").trim().slice(0, 60);
}

export async function placeFile(upload: ContractUpload, by: { name: string; role: string }): Promise<IntakeResult> {
  const { buffer, name, storageKey, fields } = upload;
  const path = fields.path || name;
  // anything that does not become a repository contract needs no stored copy
  const discard = async <T>(result: T): Promise<T> => {
    if (storageKey) await deleteFile(storageKey).catch(() => undefined);
    return result;
  };

  if (/\.(xlsx|csv)$/i.test(name)) {
    const parsed = await parseReviewWorkbook(buffer).catch((e: unknown) => {
      if (e instanceof IngestError) return null;
      throw e;
    });
    if (!parsed || (!parsed.reviews.length && !parsed.additions.length))
      return discard({ placed: "skipped", canForce: false, detail: 'No clause list in this spreadsheet (it needs a "Full text" column). A contract register is imported on the Register page.' });
    if (by.role === "member") return discard({ placed: "skipped", canForce: false, detail: "A clause list. Only admin and legal accounts can import one." });
    return discard({ placed: "library", detail: describeImport(await importClauseReview(parsed, name, by.name)) });
  }

  if (/\.pdf$/i.test(name)) {
    const topics = await parseClauseLibrary(buffer).catch(() => []); // an unreadable file is explained below
    if (topics.some((t) => t.variants.length)) {
      const r = await importLibrary(topics, name);
      return discard({ placed: "library", detail: [r.added && `${many(r.added, "clause")} added`, r.updated && `${r.updated} updated`].filter(Boolean).join(", ") || "Nothing new" });
    }
  }

  try {
    const doc = await ingestFile(buffer, name, {
      kind: "REPOSITORY",
      storageKey,
      ocrPages: upload.ocrPages,
      tags: folderTag(path),
      status: /(?:^|[^a-z])draft(?:[^a-z]|$)/i.test(path) ? "draft" : undefined,
      before: async (pages, text) => {
        const same = await prisma.document.findFirst({ where: { kind: "REPOSITORY", text }, select: { id: true, title: true } });
        if (same) throw new NotPlaced({ placed: "duplicate", ...same, detail: `Already in the repository as "${same.title}"` });
        const read = recogniseContract(pages, name);
        if (!read.contract && fields.force !== "true") throw new NotPlaced({ placed: "skipped", canForce: true, detail: read.reason });
      },
    });
    return { placed: "repository", id: doc.id, title: doc.title, contractType: doc.contractType, entity: doc.entity, detail: "" };
  } catch (e) {
    // ingestFile has already removed the stored copy
    if (e instanceof NotPlaced) return e.result;
    throw e;
  }
}

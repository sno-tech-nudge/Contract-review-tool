import { prisma } from "../db";
import { extractText, mergeOcr, mimeFor } from "../extract";
import { deleteFile, saveFile } from "../storage";
import { DocText } from "../text/locate";
import { segment } from "./segment";
import { clauseExamples, guessContractType, learnContractType, learnedClauseType, loadLearnedModels } from "../learning";
import { applyLearnedTypes } from "../review/semantic";
import { tryEmbedPassages } from "../embeddings";
import type { ContractType } from "./types";
import { detectEntity, isEntity } from "./entities";
import { findExpiry } from "./expiry";
import { isContractStatus } from "./status";

export type IngestOptions = {
  kind: "REPOSITORY" | "REVIEW";
  title?: string;
  contractType?: ContractType | "";
  entity?: string; // nudge | delta | spark | ntpl | usa; detected when not given
  counterparty?: string;
  tags?: string;
  isTemplate?: boolean;
  status?: string; // draft | review | signing | signed; repository contracts default to signed
  storageKey?: string; // set when the file is already in storage (direct browser upload)
  ocrPages?: unknown; // per-page text recognised in the browser for scanned pages
  before?: (pages: string[], text: string) => Promise<void>; // looks at the text before anything is stored; throw to refuse the file
  learnType?: boolean; // false when contractType is a carried-over guess, not a person's choice
};

export class IngestError extends Error {}

// How long an upload waits for clause meaning vectors before storing the file
// without them (word matching still works; reviews compute vectors later).
const EMBED_BUDGET_MS = 40_000;

function withinTime<T>(work: Promise<T | null>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`Embeddings took over ${ms / 1000}s; storing the file without them.`);
      resolve(null);
    }, ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

// A file that opened but could not be read, in words a person can act on.
function unreadableMessage(err: unknown, mimeType: string): string {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/password|encrypt/i.test(text)) return "This PDF is password-protected. Save a copy without the password and upload that.";
  if (mimeType === "application/pdf") return "This PDF could not be opened. It may be damaged: save a fresh copy (for example with Print to PDF) and upload it again.";
  if (mimeType.includes("wordprocessingml"))
    return "This Word file could not be opened. It may be damaged, or an old .doc file renamed to .docx: open it in Word, save it as .docx and upload it again.";
  return "This file could not be read. Check that it opens on your computer and upload it again.";
}

export function titleFromFileName(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function ingestFile(buffer: Buffer, fileName: string, opts: IngestOptions) {
  try {
    return await ingest(buffer, fileName, opts);
  } catch (err) {
    // don't leave an orphaned upload behind when the file can't be used
    if (opts.storageKey) await deleteFile(opts.storageKey).catch(() => {});
    throw err;
  }
}

async function ingest(buffer: Buffer, fileName: string, opts: IngestOptions) {
  const mimeType = mimeFor(fileName);
  if (!mimeType) throw new IngestError("Only PDF, Word (.docx) and plain text files are supported.");

  let extracted: Awaited<ReturnType<typeof extractText>>;
  try {
    extracted = await extractText(buffer, mimeType);
  } catch (err) {
    console.error("Could not read an uploaded file:", err);
    throw new IngestError(unreadableMessage(err, mimeType));
  }
  const { pages, usedOcr } = mergeOcr(extracted.pages, opts.ocrPages);
  const pageCount = extracted.pageCount;
  const doc = new DocText(pages);
  if (doc.full.replace(/\s/g, "").length < 50) {
    throw new IngestError(
      mimeType === "application/pdf"
        ? "No readable text found. If this is a scanned PDF, upload it again here and let the text recognition finish."
        : "This file has almost no text in it, so there is nothing to read. Check it is the full contract."
    );
  }

  await opts.before?.(pages, doc.full);

  const models = await loadLearnedModels();
  const detected = guessContractType(doc.full, models);
  // types people confirmed for near-identical clauses, by meaning when the
  // model is available (it also caches the vectors later reviews compare against).
  // Only a refinement: if the model is slow to load or the contract is very
  // long, the file is stored without it rather than the upload timing out.
  let segments = segment(doc, (h, t) => learnedClauseType(h, t, models));
  const vectors = await withinTime(tryEmbedPassages(segments.map((s) => `${s.heading} ${s.text}`)), EMBED_BUDGET_MS);
  if (vectors) segments = await applyLearnedTypes(segments, vectors, await clauseExamples());
  const storageKey = opts.storageKey ?? (await saveFile(buffer, fileName, mimeType));
  const expiry = findExpiry(doc);

  const created = await prisma.document.create({
    data: {
      kind: opts.kind,
      title: opts.title?.trim() || titleFromFileName(fileName),
      fileName,
      mimeType,
      size: buffer.length,
      storageKey,
      contractType: opts.contractType || detected.type,
      entity: isEntity(opts.entity) ? opts.entity : detectEntity(doc.full),
      counterparty: opts.counterparty ?? "",
      tags: opts.tags ?? "",
      isTemplate: opts.isTemplate ?? false,
      // the repository holds signed contracts and approved templates
      status: isContractStatus(opts.status) ? opts.status : opts.kind === "REPOSITORY" && !opts.isTemplate ? "signed" : "",
      expiresOn: expiry?.date ?? "",
      expirySource: expiry?.how ?? "none",
      expiryQuote: expiry?.quote ?? "",
      expiryPage: expiry?.page ?? 0,
      pageCount,
      textSource: usedOcr ? "ocr" : "pdf",
      text: doc.full,
      pagesJson: JSON.stringify(pages),
      clauses: {
        create: segments.map((s) => ({
          position: s.position,
          heading: s.heading.slice(0, 200),
          text: s.text,
          clauseType: s.type,
          page: s.page,
        })),
      },
    },
  });

  // A type chosen by a person (a folder, a picker) is a confirmed example to learn from.
  if (opts.contractType && opts.learnType !== false) await learnContractType(created.id, created.title, doc.full, opts.contractType, detected.type);
  return created;
}

// Contracts stored before expiry dates were read: read theirs, a batch at a
// time, the first time a list that shows them is opened.
export async function fillMissingExpiry(limit = 40) {
  const docs = await prisma.document.findMany({ where: { kind: "REPOSITORY", expirySource: "" }, select: { id: true, pagesJson: true }, take: limit });
  for (const d of docs) {
    let pages: string[] = [];
    try {
      pages = JSON.parse(d.pagesJson) as string[];
    } catch {}
    const expiry = Array.isArray(pages) && pages.length ? findExpiry(new DocText(pages)) : null;
    await prisma.document.update({
      where: { id: d.id },
      data: { expiresOn: expiry?.date ?? "", expirySource: expiry?.how ?? "none", expiryQuote: expiry?.quote ?? "", expiryPage: expiry?.page ?? 0 },
    });
  }
  return docs.length;
}

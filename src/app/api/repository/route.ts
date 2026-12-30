import { NextResponse } from "next/server";
import { handleError, readContractUpload } from "@/lib/api";
import { ingestFile } from "@/lib/contracts/ingest";
import { recogniseContract } from "@/lib/intake/recognise";
import { CONTRACT_TYPE_KEYS, type ContractType } from "@/lib/contracts/types";

export const runtime = "nodejs";
export const maxDuration = 300; // long or scanned contracts and a cold start can take minutes

// The file is plainly some other paper (a receipt, an invoice). Thrown before
// anything is stored; ingestFile removes the upload.
class NotAContract extends Error {}

// Adds one file to the repository. The client uploads files one at a time so
// each can show its own progress and error. A file that looks like another kind
// of paper is held back until the person says to add it anyway (force).
export async function POST(request: Request) {
  try {
    const upload = await readContractUpload(request);
    const requested = (upload.fields.contractType ?? "") as ContractType;
    const doc = await ingestFile(upload.buffer, upload.name, {
      kind: "REPOSITORY",
      contractType: CONTRACT_TYPE_KEYS.includes(requested) ? requested : undefined,
      isTemplate: upload.fields.isTemplate === "true",
      entity: upload.fields.entity,
      storageKey: upload.storageKey,
      ocrPages: upload.ocrPages,
      before: async (pages) => {
        const read = recogniseContract(pages, upload.name);
        if (!read.contract && read.other && upload.fields.force !== "true") throw new NotAContract(read.reason);
      },
    });
    return NextResponse.json({ id: doc.id, title: doc.title, contractType: doc.contractType, entity: doc.entity, pageCount: doc.pageCount });
  } catch (err) {
    if (err instanceof NotAContract) return NextResponse.json({ skipped: err.message });
    return handleError(err);
  }
}

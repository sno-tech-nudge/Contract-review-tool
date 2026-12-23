import { NextResponse } from "next/server";
import { handleError, jsonError, readContractUpload } from "@/lib/api";
import { IngestError } from "@/lib/contracts/ingest";
import { importLibrary } from "@/lib/library";
import { parseClauseLibrary } from "@/lib/library/parse";
import { deleteFile } from "@/lib/storage";
import { importClauseReview, parseReviewWorkbook } from "@/lib/library/review-import";
import { currentUser } from "@/lib/users";

export const maxDuration = 300; // long or scanned contracts and a cold start can take minutes

// Import one clause-library PDF (standard and alternative clauses per topic),
// or a legal reviewer's copy of the library download (.xlsx, or a sheet of it
// saved as .csv) with a view and comment per clause.
export async function POST(request: Request) {
  let storageKey: string | undefined;
  try {
    const upload = await readContractUpload(request);
    storageKey = upload.storageKey;
    if (/\.(xlsx|csv)$/i.test(upload.name)) {
      const me = await currentUser();
      if (!me || me.role === "member") return jsonError("Only admin and legal accounts can import a legal review.", 403);
      const result = await importClauseReview(await parseReviewWorkbook(upload.buffer), upload.name, me.name);
      return NextResponse.json({ ...result, kind: "review" });
    }
    if (!/\.pdf$/i.test(upload.name)) throw new IngestError("Clause libraries are imported from PDF exports, and legal reviews from the reviewed download (.xlsx or .csv).");
    const topics = await parseClauseLibrary(upload.buffer);
    if (!topics.length) {
      return jsonError(`"${upload.name}" does not look like a clause library export: it has no "Standard Clause" or "Alternative Clauses" sections.`, 422);
    }
    const result = await importLibrary(topics, upload.name);
    return NextResponse.json(result);
  } catch (err) {
    return handleError(err);
  } finally {
    // the wording now lives in the database; the uploaded copy is not needed
    if (storageKey) await deleteFile(storageKey).catch(() => undefined);
  }
}

import { prisma } from "@/lib/db";
import { handleError, jsonError } from "@/lib/api";
import { readFile } from "@/lib/storage";
import { currentUser } from "@/lib/users";
import { readResult } from "@/lib/review/types";
import { addComments, docxFromPages, initialsOf } from "@/lib/word/docx";
import { wordComments } from "@/lib/word/review-comments";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// The contract as a Word file with the review as margin comments, under the
// signed-in person's name so they can edit, answer or delete them before
// sending the file on. A Word upload keeps its own formatting; a PDF or text
// upload becomes a plain Word copy of its text.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return jsonError("Sign in to download this.", 401);
  const { id } = await params;
  const review = await prisma.review.findUnique({
    where: { id },
    include: {
      document: true,
      feedback: { select: { findingId: true, verdict: true } },
      missed: { where: { status: { not: "dismissed" } }, orderBy: { createdAt: "asc" }, select: { quote: true, note: true, severity: true, userName: true } },
    },
  });
  if (!review) return jsonError("Review not found.", 404);
  if (review.status !== "COMPLETE") return jsonError("The review has not finished yet.", 409);
  try {
    const d = review.document;
    const fromText = d.mimeType !== DOCX;
    const source = fromText ? await docxFromPages(JSON.parse(d.pagesJson) as string[], d.title) : await readFile(d.storageKey);
    const comments = wordComments({
      result: readResult(review.resultJson),
      riskScore: review.riskScore,
      notRelevant: new Set(review.feedback.filter((f) => f.verdict === "not_relevant").map((f) => f.findingId)),
      missed: review.missed,
      fromText,
    });
    const name = user.kind === "person" ? user.name : "Reviewer";
    const { buffer, placement } = await addComments(source, comments, { name, initials: initialsOf(name), date: new Date() });

    const fileName = `${d.fileName.replace(/\.[^.]+$/, "")} - review comments.docx`;
    // streamed in pieces: Vercel refuses unstreamed responses over 4.5 MB
    const CHUNK = 256 * 1024;
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= buffer.length) return controller.close();
        controller.enqueue(new Uint8Array(buffer.subarray(at, at + CHUNK)));
        at += CHUNK;
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": DOCX,
        "Content-Length": String(buffer.length),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
        "X-Comments-Placed": String(placement.placed),
        "X-Comments-Not-Found": String(placement.notFound),
      },
    });
  } catch (err) {
    return handleError(err);
  }
}

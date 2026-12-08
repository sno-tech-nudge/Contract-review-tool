import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { handleError, jsonError } from "@/lib/api";
import { ingestFile } from "@/lib/contracts/ingest";
import { readFile } from "@/lib/storage";
import type { ContractType } from "@/lib/contracts/types";

export const maxDuration = 300; // long or scanned contracts and a cold start can take minutes

// Files a reviewed contract into the repository so future reviews learn from it.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const review = await prisma.review.findUnique({ where: { id }, include: { document: true } });
  if (!review) return jsonError("Review not found.", 404);
  const body = (await request.json().catch(() => ({}))) as { isTemplate?: boolean };
  try {
    const d = review.document;
    const doc = await ingestFile(await readFile(d.storageKey), d.fileName, {
      kind: "REPOSITORY",
      title: d.title,
      contractType: review.contractType as ContractType,
      entity: d.entity,
      learnType: false,
      counterparty: d.counterparty,
      isTemplate: Boolean(body.isTemplate),
      // keeps the text of scanned contracts, which the file alone no longer provides
      ocrPages: JSON.parse(d.pagesJson),
    });
    return NextResponse.json({ id: doc.id });
  } catch (err) {
    return handleError(err);
  }
}

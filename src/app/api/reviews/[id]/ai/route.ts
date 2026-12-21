import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/api";
import { aiEnabled } from "@/lib/ai/provider";
import { addAiReview } from "@/lib/ai/add";

export const runtime = "nodejs";
export const maxDuration = 300;

// Adds the AI's summary, key terms and extra risks to an existing review
// (src/lib/ai/add.ts).
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!aiEnabled()) return jsonError("AI review is not configured.", 400);
  if (!(await prisma.review.findUnique({ where: { id }, select: { id: true } }))) return jsonError("Review not found.", 404);
  const result = await addAiReview(id);
  return NextResponse.json({ status: result.ai.status, error: result.ai.error });
}

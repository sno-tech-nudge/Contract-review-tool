import { NextResponse } from "next/server";
import { jsonError } from "@/lib/api";
import { deleteLibraryClause, updateLibraryClause } from "@/lib/library";
import { prisma } from "@/lib/db";
import { setLibraryStatus } from "@/lib/library/review-import";
import { LIBRARY_STATUSES, type LibraryStatus } from "@/lib/library/review-text";
import { currentUser } from "@/lib/users";

// Correct how a library clause is read: its clause type or the contract types
// it applies to. The correction retrains the clause classifier.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as { clauseType?: string; validFor?: unknown; status?: string };
  if (!(await prisma.libraryClause.findUnique({ where: { id }, select: { id: true } }))) return jsonError("Clause not found.", 404);
  if (body.status !== undefined) {
    // approving wording is a legal decision: admin and legal accounts only
    const me = await currentUser();
    if (!me || me.role === "member") return jsonError("Only admin and legal accounts can approve library wording.", 403);
    if (!LIBRARY_STATUSES.includes(body.status as LibraryStatus)) return jsonError("Unknown status.", 400);
    const clause = await setLibraryStatus(id, body.status, me.name);
    return NextResponse.json({ status: clause.status, approvedBy: clause.approvedBy, approvedOn: clause.approvedOn });
  }
  const validFor = Array.isArray(body.validFor) ? body.validFor.map(String) : undefined;
  const clause = await updateLibraryClause(id, { clauseType: body.clauseType, validFor });
  return NextResponse.json({ clauseType: clause.clauseType, validFor: clause.validFor });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await prisma.libraryClause.findUnique({ where: { id }, select: { id: true } }))) return jsonError("Clause not found.", 404);
  await deleteLibraryClause(id);
  return NextResponse.json({ ok: true });
}

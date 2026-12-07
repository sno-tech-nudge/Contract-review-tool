import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/api";
import { currentUser } from "@/lib/users";
import { logLearning } from "@/lib/learning";
import { cleanEntry } from "@/lib/register/entry";

async function editor() {
  const me = await currentUser();
  if (!me) return jsonError("Sign in again.", 401);
  if (me.role === "member") return jsonError("Only admins and legal reviewers can change the contract register.", 403);
  return null;
}

// Edit one row of the contract register.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await editor();
  if (denied) return denied;
  const { id } = await params;
  const before = await prisma.registerEntry.findUnique({ where: { id } });
  if (!before) return jsonError("That row is no longer in the register.", 404);
  const body = (await request.json().catch(() => ({}))) as { entry?: unknown };
  const entry = cleanEntry({ ...before, ...(body.entry as object) });
  if (!entry.counterparty) return jsonError("Give the counterparty's name.");
  const saved = await prisma.registerEntry.update({ where: { id }, data: entry });
  await logLearning("register", `Edited ${entry.counterparty}'s row in the contract register.`);
  return NextResponse.json(saved);
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await editor();
  if (denied) return denied;
  const { id } = await params;
  const row = await prisma.registerEntry.findUnique({ where: { id } });
  if (!row) return jsonError("That row is no longer in the register.", 404);
  await prisma.registerEntry.delete({ where: { id } });
  await logLearning("register", `Removed ${row.counterparty}${row.entity ? ` (${row.entity})` : ""} from the contract register.`);
  return NextResponse.json({ ok: true });
}

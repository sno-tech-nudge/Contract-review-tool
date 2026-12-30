import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/api";
import { currentUser } from "@/lib/users";

// Which files of a folder the repository already has, by name and size, so
// adding the same folder again (or after it was stopped half way) only sends
// what is new. Body: { files: { name, size }[] }; answers { known: { index: id } }.
export async function POST(request: Request) {
  if (!(await currentUser())) return jsonError("Your sign-in has ended. Sign in again.", 401);
  const body = (await request.json().catch(() => ({}))) as { files?: { name?: unknown; size?: unknown }[] };
  const files = (Array.isArray(body.files) ? body.files : []).slice(0, 5000);
  const docs = await prisma.document.findMany({ where: { kind: "REPOSITORY" }, select: { id: true, fileName: true, size: true } });
  const have = new Map(docs.map((d) => [`${d.size}|${d.fileName}`, d.id]));
  const known: Record<number, string> = {};
  files.forEach((f, i) => {
    const id = have.get(`${Number(f?.size)}|${String(f?.name ?? "")}`);
    if (id && Number(f?.size) > 0) known[i] = id;
  });
  return NextResponse.json({ known });
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/api";
import { deleteFile } from "@/lib/storage";
import { learnContractType } from "@/lib/learning";
import { CONTRACT_TYPE_KEYS, type ContractType } from "@/lib/contracts/types";
import { isEntity } from "@/lib/contracts/entities";
import { isContractStatus } from "@/lib/contracts/status";
import { parseContractDate } from "@/lib/contracts/expiry";

type Patch = { title?: string; contractType?: string; entity?: string; counterparty?: string; tags?: string; isTemplate?: boolean; notes?: string; status?: string; expiresOn?: string };
type Data = Omit<Patch, "expiresOn"> & { expiresOn?: string; expirySource?: string; expiryQuote?: string; expiryPage?: number };

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Patch;
  const data: Data = {};
  if (typeof body.title === "string" && body.title.trim()) data.title = body.title.trim().slice(0, 200);
  if (CONTRACT_TYPE_KEYS.includes(body.contractType as ContractType)) data.contractType = body.contractType;
  if (isEntity(body.entity) || body.entity === "") data.entity = body.entity;
  if (typeof body.counterparty === "string") data.counterparty = body.counterparty.trim().slice(0, 200);
  if (typeof body.tags === "string") data.tags = body.tags.split(/[;,]/).map((t) => t.trim()).filter(Boolean).join(";");
  if (typeof body.isTemplate === "boolean") data.isTemplate = body.isTemplate;
  if (typeof body.notes === "string") data.notes = body.notes.slice(0, 5000);
  if (isContractStatus(body.status) || body.status === "") data.status = body.status;
  const existing = await prisma.document.findFirst({ where: { id, kind: "REPOSITORY" }, select: { title: true, text: true, contractType: true, expiresOn: true } });
  if (!existing) return jsonError("Contract not found.", 404);
  // a date typed in replaces the one read from the contract; clearing it says there is none
  if (typeof body.expiresOn === "string") {
    const date = parseContractDate(body.expiresOn);
    if (body.expiresOn.trim() && !date) return jsonError("Give the expiry date as a real date.", 400);
    if (date !== existing.expiresOn) Object.assign(data, { expiresOn: date, expirySource: "person", expiryQuote: "", expiryPage: 0 });
  }
  await prisma.document.update({ where: { id }, data });
  // Choosing a contract's type by hand teaches type detection.
  if (data.contractType) await learnContractType(id, data.title ?? existing.title, existing.text, data.contractType as ContractType, existing.contractType);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const doc = await prisma.document.findFirst({ where: { id, kind: "REPOSITORY" } });
  if (!doc) return jsonError("Contract not found.", 404);
  await prisma.document.delete({ where: { id } });
  await deleteFile(doc.storageKey);
  return NextResponse.json({ ok: true });
}

import { prisma } from "../db";
import type { RegisterRecord } from "./match";

export * from "./match";

// Every register row, as the review engine and Ask take them.
export async function loadRegister(): Promise<RegisterRecord[]> {
  const rows = await prisma.registerEntry.findMany({ orderBy: [{ programme: "asc" }, { counterparty: "asc" }, { entity: "asc" }] });
  return rows.map(({ createdAt, updatedAt, ...r }) => r);
}

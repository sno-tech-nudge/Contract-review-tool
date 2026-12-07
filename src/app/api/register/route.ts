import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/api";
import { currentUser } from "@/lib/users";
import { logLearning } from "@/lib/learning";
import { readRegisterCsv } from "@/lib/register/csv";
import { cleanEntry } from "@/lib/register/entry";

const MAX_CSV = 2 * 1024 * 1024;

// Adds to the contract register: { csv, source, asOf } imports a register
// exported as CSV, replacing the rows earlier imported from the same source;
// { entry } adds one row.
export async function POST(request: Request) {
  const me = await currentUser();
  if (!me) return jsonError("Sign in again.", 401);
  if (me.role === "member") return jsonError("Only admins and legal reviewers can change the contract register.", 403);
  const body = (await request.json().catch(() => ({}))) as { csv?: unknown; source?: unknown; asOf?: unknown; entry?: unknown };

  if (typeof body.csv === "string") {
    if (body.csv.length > MAX_CSV) return jsonError("The file is too large for a register (2 MB at most).");
    const source = String(body.source ?? "").trim().slice(0, 120);
    const asOf = String(body.asOf ?? "").trim().slice(0, 60);
    if (!source) return jsonError("Name the register, for example \"Incubator contract database\".");
    const parsed = readRegisterCsv(body.csv, { source, asOf });
    if (!parsed.rows.length) return jsonError("No rows found. The file needs a header row with a counterparty column (\"With\", \"Counterparty\" or \"Organisation\").");
    const [removed] = await prisma.$transaction([prisma.registerEntry.deleteMany({ where: { source } }), prisma.registerEntry.createMany({ data: parsed.rows })]);
    await logLearning(
      "register",
      `Imported the contract register "${source}"${asOf ? ` (${asOf})` : ""}: ${parsed.rows.length} contracts${removed.count ? `, replacing ${removed.count} from the earlier import` : ""}. Reviews now recognise these counterparties and check the entity, contract type and donor against it.`
    );
    return NextResponse.json({ imported: parsed.rows.length, replaced: removed.count, skipped: parsed.skipped, columns: parsed.columns, ignored: parsed.ignored });
  }

  const entry = cleanEntry(body.entry);
  if (!entry.counterparty) return jsonError("Give the counterparty's name.");
  const saved = await prisma.registerEntry.create({ data: entry });
  await logLearning("register", `Added ${entry.counterparty} to the contract register.`);
  return NextResponse.json(saved);
}

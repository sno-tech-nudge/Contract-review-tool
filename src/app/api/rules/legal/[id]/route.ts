import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/api";
import { currentUser } from "@/lib/users";
import { LEGAL_RULES } from "@/lib/checks/legal/rules";
import { cleanConditions, describeCondition } from "@/lib/checks/facts";
import { logLearning } from "@/lib/learning";
import { SEVERITY_ORDER } from "@/lib/review/types";

const SEVERITIES: string[] = SEVERITY_ORDER;

// Change a built-in legal or entity rule: switch it on or off, set a different
// severity ("" goes back to the rule's own), or set exceptions.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rule = LEGAL_RULES.find((r) => r.id === id);
  if (!rule) return jsonError("Unknown rule.", 404);
  const me = await currentUser();
  if (!me) return jsonError("Sign in again.", 401);
  const body = (await request.json().catch(() => ({}))) as { enabled?: unknown; severity?: unknown; exceptions?: unknown };
  const data: { enabled?: boolean; severity?: string; exceptions?: string } = {};
  if (typeof body.enabled === "boolean") data.enabled = body.enabled;
  if (typeof body.severity === "string") {
    if (body.severity && !SEVERITIES.includes(body.severity)) return jsonError("Pick a severity.");
    data.severity = body.severity === rule.severity ? "" : body.severity;
  }
  const exceptions = body.exceptions === undefined ? undefined : cleanConditions(body.exceptions);
  if (exceptions) data.exceptions = JSON.stringify(exceptions);
  if (!Object.keys(data).length) return jsonError("Nothing to change.");

  const before = await prisma.legalRuleSetting.findUnique({ where: { ruleId: id } });
  const saved = await prisma.legalRuleSetting.upsert({ where: { ruleId: id }, create: { ruleId: id, ...data }, update: data });

  const changes: string[] = [];
  if (data.enabled !== undefined && data.enabled !== (before?.enabled ?? true)) changes.push(data.enabled ? "switched it on" : "switched it off");
  if (data.severity !== undefined && data.severity !== (before?.severity ?? "")) changes.push(`set its severity to ${data.severity || rule.severity}`);
  if (exceptions && data.exceptions !== (before?.exceptions ?? "[]"))
    changes.push(exceptions.length ? `set its exceptions: not when ${exceptions.map(describeCondition).join(", or when ")}` : "removed its exceptions");
  if (changes.length) await logLearning("rule", `Changed the built-in rule "${rule.title}": ${changes.join("; ")}.`);
  return NextResponse.json(saved);
}

import { prisma } from "../../db";
import type { ContractType, Severity } from "../../contracts/types";
import type { DocText } from "../../text/locate";
import type { Finding } from "../../review/types";
import { evaluateExceptions, parseConditions, type Condition, type ContractFacts } from "../facts";
import { buildContext, LAWS, LEGAL_RULES } from "./rules";

// What the team changed about a built-in rule on the Rules page: a different
// severity, or exceptions (conditions on the contract's facts) when it does
// not apply. The rule's own logic stays in code.
export type LegalRuleOverride = { severity?: Severity; exceptions: Condition[] };
export type LegalSettings = { disabled: Set<string>; overrides: Record<string, LegalRuleOverride> };

const SEVERITIES = new Set(["critical", "high", "medium", "low", "info"]);

export function legalOverride(row: { severity: string; exceptions: string }): LegalRuleOverride | null {
  const exceptions = parseConditions(row.exceptions || "[]");
  const severity = SEVERITIES.has(row.severity) ? (row.severity as Severity) : undefined;
  return severity || exceptions.length ? { severity, exceptions } : null;
}

export async function loadLegalSettings(): Promise<LegalSettings> {
  const rows = await prisma.legalRuleSetting.findMany();
  const overrides: Record<string, LegalRuleOverride> = {};
  for (const r of rows) {
    const o = legalOverride(r);
    if (o) overrides[r.ruleId] = o;
  }
  return { disabled: new Set(rows.filter((r) => !r.enabled).map((r) => r.ruleId)), overrides };
}

export async function disabledLegalRules(): Promise<Set<string>> {
  return (await loadLegalSettings()).disabled;
}

export function runLegalCheck(
  doc: DocText,
  contractType: ContractType,
  disabled: Set<string>,
  entity = "",
  opts: { overrides?: Record<string, LegalRuleOverride>; facts?: ContractFacts } = {}
): { findings: Finding[]; rulesRun: number } {
  const ctx = buildContext(doc, contractType, entity);
  const findings: Finding[] = [];
  let rulesRun = 0;
  for (const rule of LEGAL_RULES) {
    if (disabled.has(rule.id) || !rule.applies(ctx)) continue;
    rulesRun++;
    const override = opts.overrides?.[rule.id];
    const severity = override?.severity ?? rule.severity;
    const base = {
      id: `legal-${rule.id}`,
      ruleKey: `legal:${rule.id}`,
      check: "legal" as const,
      category: LAWS[rule.law].label,
      title: rule.title,
    };
    const excused = override?.exceptions.length ? evaluateExceptions(override.exceptions, opts.facts ?? {}, doc.full).excused : null;
    if (excused) {
      findings.push({ ...base, detail: `Not applied: ${excused}, an exception the team set for this rule.`, severity: "info", status: "pass", reference: rule.reference });
      continue;
    }
    const outcome = rule.evaluate(ctx);
    const quote = outcome.evidence?.quote || undefined;
    findings.push({
      ...base,
      detail: outcome.detail,
      // passed rules keep their weight out of the score
      severity: outcome.status === "pass" ? "info" : severity,
      status: outcome.status,
      quote,
      page: quote ? outcome.evidence?.page : undefined,
      reference: rule.reference,
      recommendation: outcome.status === "pass" ? undefined : rule.recommendation,
    });
  }
  return { findings, rulesRun };
}

// When detection is unsure of a contract's type, the contract register can
// say what kind of contract it is (its "nature"). Pure: reads nothing.
import { contractTypeScores } from "../contracts/classify";
import type { ContractType } from "../contracts/types";
import { matchRegister, natureLabel, NATURES, type RegisterRecord } from "./match";

// Detection is sure when the opening pages name the kind of document (a title
// phrase adds 20 or 40) or the CSR override applies (35): keyword counts alone
// never pass the generic cap of 12. A learned match is always sure.
export const SURE_SCORE = 20;

export type RegisterTypeChoice = {
  type: ContractType;
  nature: string; // the register row's nature
  natureLabel: string;
  counterparty: string; // the register row's counterparty
  detected: string; // what detection said
};

export function typeFromRegister(input: {
  fullText: string; // the contract's text
  flatText: string; // the same, line breaks within paragraphs flattened (DocText.flat)
  current: ContractType; // the type the review would otherwise use
  detected: { type: string; learned?: boolean };
  register: RegisterRecord[];
  counterparty?: string;
  entity?: string;
}): RegisterTypeChoice | null {
  if (input.detected.learned || !input.register.length) return null;
  const scores = contractTypeScores(input.fullText);
  if (Math.max(0, ...scores.map((s) => s.score)) >= SURE_SCORE) return null;
  const match = matchRegister(input.flatText, input.register, { counterparty: input.counterparty, entity: input.entity });
  if (!match) return null;
  const nature = match.record.nature;
  const allowed = ((NATURES as Record<string, { types: readonly string[] }>)[nature]?.types ?? []) as ContractType[];
  if (!allowed.length || allowed.includes(input.current)) return null;
  // the allowed type the contract's own wording leans to most; ties go to the
  // nature's own order (its most usual form first)
  const score = (t: ContractType) => scores.find((s) => s.key === t)?.score ?? 0;
  const type = allowed.reduce((best, t) => (score(t) > score(best) ? t : best), allowed[0]);
  return { type, nature, natureLabel: natureLabel(nature), counterparty: match.record.counterparty, detected: input.detected.type };
}

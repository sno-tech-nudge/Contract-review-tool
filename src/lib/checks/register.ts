// Checks against the team's contract register: does the contract under
// review agree with what the register says about it (signing entity, kind of
// contract, donor)? The register is the team's own record, so these are
// questions to settle, not legal problems. Pure: the engine passes the rows in.

import type { ContractType } from "../contracts/types";
import { contractTypeLabel, lowerLabel } from "../contracts/types";
import { entityLabel } from "../contracts/entities";
import type { DocText } from "../text/locate";
import { documentMatches, matchRegister, mentions, natureFits, natureLabel, type RegisterRecord } from "../register/match";
import type { Finding, RegisterContext } from "../review/types";

const CATEGORY = "Contract register";

// The checks, for the knowledge catalogue and the rebuild guide.
export const REGISTER_CHECKS = [
  { ruleKey: "register:entity", severity: "confirm", status: "warning", when: "The register has the counterparty only under other entities than the one the contract is filed under." },
  { ruleKey: "register:nature", severity: "confirm", status: "warning", when: "The register's nature for the row does not allow the contract type being reviewed (NATURES[nature].types)." },
  { ruleKey: "register:donor", severity: "confirm", status: "warning, or pass when named", when: "The row is a grant or sub-grant with a donor, and the contract does not name the donor (named = the donor's distinctive words, capitalised, anywhere in the contract)." },
] as const;

// "Incubator contract database, June 2026"
const sourceOf = (r: RegisterRecord) => [r.source || "Contract register", r.asOf].filter(Boolean).join(", ");

// "Kestrel Learning Foundation's Incubator cohort sub-grant"
function describe(r: RegisterRecord): string {
  const what = [r.programme, r.purpose && r.purpose !== r.programme ? r.purpose : ""].filter(Boolean).join(" · ");
  return `${r.counterparty}${what ? ` (${what})` : ""}`;
}

export type RegisterCheck = { findings: Finding[]; context: RegisterContext | null; donor?: string; programme?: string };

export function runRegisterCheck(input: {
  doc: DocText;
  contractType: ContractType;
  entity: string;
  counterparty?: string;
  register: RegisterRecord[];
  repository: { id: string; title: string; entity: string; text: string; fileName?: string }[];
}): RegisterCheck {
  const { doc, contractType, entity, register } = input;
  const match = matchRegister(doc.flat, register, { counterparty: input.counterparty, entity });
  if (!match) return { findings: [], context: null };
  const { record, rows } = match;
  const findings: Finding[] = [];
  const where = match.hit ? { quote: match.hit.quote, page: doc.pageAt(match.hit.start) } : {};
  const reference = sourceOf(record);

  // The register says another entity signs with this counterparty.
  if (record.entity && entity && !rows.some((r) => r.entity === entity)) {
    findings.push({
      id: "register-entity",
      ruleKey: "register:entity",
      check: "business",
      category: CATEGORY,
      title: `The register has ${record.counterparty} contracting with ${entityLabel(record.entity)}`,
      detail: `The contract register lists ${describe(record)} under ${entityLabel(record.entity)}, but this contract is filed under ${entityLabel(entity)}.`,
      severity: "confirm",
      status: "warning",
      ...where,
      reference,
      recommendation: "Confirm which entity should sign. If the register is right, change the contract's entity (and its parties clause); if not, correct the register.",
    });
  }

  // The register records a different kind of contract.
  if (record.nature && !natureFits(record.nature, contractType)) {
    findings.push({
      id: "register-nature",
      ruleKey: "register:nature",
      check: "business",
      category: CATEGORY,
      title: `The register records a ${lowerLabel(natureLabel(record.nature))}, not a ${lowerLabel(contractTypeLabel(contractType))}`,
      detail: `The contract register lists ${describe(record)} as a ${lowerLabel(natureLabel(record.nature))}, but this contract is being reviewed as a ${lowerLabel(contractTypeLabel(contractType))}. The checks that run depend on the type.`,
      severity: "confirm",
      status: "warning",
      ...where,
      reference,
      recommendation: "Pick the contract type that matches what this agreement does, or correct the register.",
    });
  }

  // A grant passed on from a donor usually names the source of funds.
  if (record.donor && (record.nature === "subgrant" || record.nature === "grant")) {
    const hit = mentions(doc.flat, record.donor);
    const named = !!hit;
    findings.push({
      id: "register-donor",
      ruleKey: "register:donor",
      check: "business",
      category: CATEGORY,
      title: named ? `Names the donor, ${record.donor}` : `Does not name the donor, ${record.donor}`,
      detail: named
        ? `The contract register says this ${lowerLabel(natureLabel(record.nature))} is funded by ${record.donor}, and the contract names them.`
        : `The contract register says this ${lowerLabel(natureLabel(record.nature))} is funded by ${record.donor}, but the contract does not name them. A grant made from a donor's funds usually names the source and passes on the donor's conditions (use of funds, reporting, acknowledgement).`,
      severity: named ? "info" : "confirm",
      status: named ? "pass" : "warning",
      ...(hit ? { quote: doc.sentenceAt(hit.start).quote, page: doc.pageAt(hit.start) } : {}),
      reference,
      recommendation: named ? undefined : `Check whether ${record.donor}'s grant terms need to be passed on, and name the source of funds if so.`,
    });
  }

  const inRepository = input.repository.filter((d) => rows.some((r) => documentMatches(r, d))).map((d) => ({ id: d.id, title: d.title, entity: d.entity }));
  return {
    findings,
    context: {
      record,
      matchedName: match.matchedName,
      how: match.how,
      ...where,
      rows,
      programmeRows: record.programme ? register.filter((r) => r.programme === record.programme).length : 0,
      inRepository,
    },
    donor: record.donor || undefined,
    programme: record.programme || undefined,
  };
}

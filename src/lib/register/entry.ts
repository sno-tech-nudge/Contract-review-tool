import { isEntity, normaliseEntity } from "../contracts/entities";
import { NATURES, STATUSES, type RegisterRecord } from "./match";
import { parseContractDate } from "../contracts/expiry";

// A register row as saved: known keys only, trimmed, values checked.
export function cleanEntry(raw: unknown): Omit<RegisterRecord, "id"> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (k: string, max = 300) => String(r[k] ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const entity = normaliseEntity(s("entity"));
  return {
    source: s("source", 120),
    asOf: s("asOf", 60),
    programme: s("programme", 120),
    counterparty: s("counterparty", 200),
    aliases: s("aliases", 400),
    purpose: s("purpose"),
    nature: s("nature") in NATURES ? s("nature") : "other",
    status: s("status") in STATUSES ? s("status") : "",
    expiresOn: parseContractDate(s("expiresOn", 40)),
    entity: isEntity(entity) ? entity : "",
    donor: s("donor", 200),
    contractFile: s("contractFile"),
    remarks: s("remarks"),
  };
}

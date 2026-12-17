"use client";

import Link from "next/link";
import { entityLabel } from "@/lib/contracts/entities";
import { natureLabel, statusLabel } from "@/lib/register/match";
import { formatDate } from "@/components/ui";
import type { RegisterContext } from "@/lib/review/types";

// What the team's contract register says about this contract: its programme,
// donor and status, the same counterparty's other contracts, and the stored
// copies of them.
export function RegisterCard({ register, onLocate }: { register: RegisterContext; onLocate: (r: { quote?: string; page?: number }) => void }) {
  const { record, rows } = register;
  const others = rows.filter((r) => r.id !== record.id);
  const source = [record.source || "Contract register", record.asOf].filter(Boolean).join(", ");
  const row = (label: string, value: string) =>
    value ? (
      <div className="register-card__row">
        <span>{label}</span>
        <span>{value}</span>
      </div>
    ) : null;

  return (
    <div className="block">
      <div className="block__head">
        <span className="kicker">Contract register</span>
        <span className="fact-source">{source}</span>
      </div>
      <p className="caption" style={{ marginTop: 0 }}>
        {register.how === "counterparty" ? "The counterparty, " : "The contract names "}
        {register.quote ? (
          <button className="link-button" onClick={() => onLocate({ quote: register.quote, page: register.page })}>
            {register.quote}
          </button>
        ) : (
          register.matchedName
        )}
        {register.how === "counterparty" ? ", is in the register." : ", who is in the register."}
      </p>
      <div className="register-card">
        {row("Counterparty", record.counterparty)}
        {row("Programme", [record.programme, record.purpose && record.purpose !== record.programme ? record.purpose : ""].filter(Boolean).join(" · "))}
        {row("Nature", natureLabel(record.nature))}
        {row("Entity", record.entity ? entityLabel(record.entity) : "")}
        {row("Donor", record.donor)}
        {row("Status", statusLabel(record.status))}
        {row("Expires", record.expiresOn ? formatDate(record.expiresOn) : "")}
        {row("Signed copy", record.contractFile && !/^missing$/i.test(record.contractFile) ? record.contractFile : /missing/i.test(record.remarks) ? "None on record" : "")}
      </div>
      {others.length > 0 && (
        <>
          <p className="caption" style={{ marginBottom: 0 }}>
            The register also has {others.length === 1 ? "this contract" : "these contracts"} with them:
          </p>
          <ul className="register-card__list">
            {others.map((r) => (
              <li key={r.id}>
                {[r.entity ? entityLabel(r.entity) : "", natureLabel(r.nature).toLowerCase(), r.programme].filter(Boolean).join(", ")}: {statusLabel(r.status).toLowerCase()}
                {/missing/i.test(r.remarks) && !r.contractFile ? ", no signed copy on record" : ""}
              </li>
            ))}
          </ul>
        </>
      )}
      {register.inRepository.length > 0 && (
        <>
          <p className="caption" style={{ marginBottom: 0 }}>Stored in the repository:</p>
          <ul className="register-card__list">
            {register.inRepository.map((d) => (
              <li key={d.id}>
                <Link className="rowlink" href={`/repository/${d.id}`}>
                  {d.title}
                </Link>
                {d.entity && <span className="caption"> · {entityLabel(d.entity)}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {register.programmeRows > 1 && (
        <p className="caption" style={{ marginBottom: 0 }}>
          <Link className="rowlink" href="/register">
            {register.programmeRows} contracts in {record.programme}
          </Link>{" "}
          in the register.
        </p>
      )}
    </div>
  );
}

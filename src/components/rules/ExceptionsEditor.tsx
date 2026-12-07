"use client";

import { Plus, X } from "lucide-react";
import { FACT_FIELDS, type Condition, type ConditionField } from "@/lib/checks/facts";

const CONDITION_FIELDS = Object.keys(FACT_FIELDS) as ConditionField[];

// The conditions under which a rule does not apply ("contract value below
// ₹2,00,000"). Used by business rules and by the built-in entity and legal rules.
export function ExceptionsEditor({ value, onChange }: { value: Condition[]; onChange: (next: Condition[]) => void }) {
  return (
    <div className="field">
      <span className="field__label">Exceptions: the rule does not apply when</span>
      {value.map((c, i) => {
        const numeric = FACT_FIELDS[c.field].numeric;
        const change = (patch: Partial<Condition>) => onChange(value.map((x, j) => (j === i ? ({ ...x, ...patch } as Condition) : x)));
        return (
          <div className="exception-row" key={i}>
            <select
              className="select"
              value={c.field}
              aria-label="Fact"
              onChange={(e) => {
                const field = e.target.value as ConditionField;
                change({ field, op: FACT_FIELDS[field].numeric ? "lt" : "contains", value: "" });
              }}
            >
              {CONDITION_FIELDS.map((f) => (
                <option key={f} value={f}>
                  {FACT_FIELDS[f].label}
                </option>
              ))}
            </select>
            {numeric ? (
              <select className="select" value={c.op} aria-label="Comparison" onChange={(e) => change({ op: e.target.value as Condition["op"] })}>
                <option value="lt">is below</option>
                <option value="gt">is above</option>
              </select>
            ) : (
              <span className="exception-row__op">{c.field === "counterparty" || c.field === "donor" ? "name includes" : "includes"}</span>
            )}
            <input
              className="input"
              value={c.value}
              inputMode={numeric ? "numeric" : undefined}
              aria-label="Value"
              placeholder={c.field === "value" ? "200000" : c.field === "months" ? "6" : c.field === "employees" ? "10" : c.field === "counterparty" ? "e.g. Government of" : c.field === "donor" ? "e.g. Harbourline Finance" : c.field === "programme" ? "e.g. Incubator" : "e.g. as per the funder's standard terms"}
              onChange={(e) => change({ value: e.target.value })}
            />
            {numeric && c.value && Number.isFinite(Number(c.value.replace(/,/g, ""))) && (
              <span className="exception-row__unit">{c.field === "value" ? `₹${Number(c.value.replace(/,/g, "")).toLocaleString("en-IN")}` : FACT_FIELDS[c.field].unit}</span>
            )}
            <button type="button" className="btn btn--ghost btn--icon btn--sm" aria-label="Remove this exception" onClick={() => onChange(value.filter((_, j) => j !== i))}>
              <X />
            </button>
          </div>
        );
      })}
      <button type="button" className="btn btn--ghost btn--sm" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...value, { field: "value", op: "lt", value: "" }])}>
        <Plus /> Add an exception
      </button>
      <span className="field__help">
        Value, duration and counterparty are read from each contract; donor and programme come from the contract register. Counterparty employees is entered by a reviewer; until then the rule still runs and says what to confirm.
      </span>
    </div>
  );
}

"use client";

import { AlertTriangle } from "lucide-react";
import type { DealSummary } from "@/lib/review/deal";

// Step 1 of the review approach, shown before any clause: what the deal is,
// whose side we are on, and whether it needs to go to senior people.
export function DealCard({ deal, onLocate }: { deal: DealSummary; onLocate: (r: { quote?: string; page?: number }) => void }) {
  const row = (label: string, value: React.ReactNode) => (
    <div className="register-card__row">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
  const quoted = (text: string, at?: { quote?: string; page?: number }) =>
    at?.quote ? (
      <button className="link-button" onClick={() => onLocate(at)} title={at.quote}>
        {text}
      </button>
    ) : (
      text
    );

  return (
    <>
      {deal.escalate.length > 0 && (
        <div className="block escalate">
          <div className="block__head">
            <span className="kicker">
              <AlertTriangle size={13} aria-hidden /> Escalate before signing
            </span>
            <span className="caption">To the CS, senior management or external counsel</span>
          </div>
          <ul className="escalate__list">
            {deal.escalate.map((e) => (
              <li key={e.key}>{quoted(e.reason, e)}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="block">
        <div className="block__head">
          <span className="kicker">The deal</span>
          <span className="caption">Read before the clauses</span>
        </div>
        <div className="register-card">
          {row("Signing entity", deal.entity)}
          {row(
            "Our role",
            deal.role ? (
              <>
                {quoted(deal.role.label, deal.role)}
                {deal.role.term && <span className="caption"> as “{deal.role.term}”</span>}
                {deal.role.source === "ai" && <span className="caption"> (read by AI)</span>}
              </>
            ) : (
              "Not clear from the wording: confirm whose side we are on"
            )
          )}
          {row("Whose paper", deal.paper.label)}
          {row(
            "Source of funds",
            deal.funds.length ? (
              <span className="deal-funds">
                {deal.funds.map((f) => (
                  <span key={f.key}>{quoted(f.label, f)}</span>
                ))}
              </span>
            ) : (
              "Not stated"
            )
          )}
        </div>
      </div>
    </>
  );
}

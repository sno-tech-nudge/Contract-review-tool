import { contractStatusLabel } from "@/lib/contracts/status";
import { daysUntil, expiryState } from "@/lib/contracts/expiry";
import { formatDate } from "@/components/ui";

const TONE: Record<string, string> = { draft: "badge--neutral", review: "badge--gold", signing: "badge--gold", signed: "badge--moss" };

export function StatusBadge({ status }: { status: string }) {
  if (!status) return <span className="muted">–</span>;
  return <span className={`badge ${TONE[status] ?? "badge--neutral"}`}>{contractStatusLabel(status)}</span>;
}

// The last day of a contract, flagged once it has passed or is close.
export function ExpiryDate({ date, title }: { date: string; title?: string }) {
  if (!date) return <span className="muted">–</span>;
  const state = expiryState(date);
  const days = daysUntil(date);
  return (
    <span className="expiry" title={title}>
      <span className="num">{formatDate(date)}</span>
      {state === "expired" && <span className="badge badge--clay">Expired</span>}
      {state === "soon" && <span className="badge badge--gold">{days === 0 ? "Ends today" : `Ends in ${days} day${days === 1 ? "" : "s"}`}</span>}
    </span>
  );
}

export const expiryTitle = (source: string) =>
  source === "stated" ? "End date stated in the contract" : source === "term" ? "Worked out from the start date and the term in the contract" : source === "person" ? "Set by the team" : undefined;

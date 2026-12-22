import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { contractTypeLabel } from "@/lib/contracts/types";
import { readResult, riskBand, topPoints, type CheckKind, type ReviewResult } from "@/lib/review/types";
import { PrintButton } from "@/components/review/PrintButton";
import { SeverityBadge, StatusIcon, formatDate } from "@/components/ui";

export const dynamic = "force-dynamic";

const SECTIONS: { key: CheckKind; title: string }[] = [
  { key: "boilerplate", title: "Boilerplate" },
  { key: "legal", title: "Legal" },
  { key: "business", title: "Business rules" },
  { key: "ai", title: "Additional risks (AI)" },
];

// A clean, printable summary of a review: save as PDF from the browser.
export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const review = await prisma.review.findUnique({ where: { id }, include: { document: true } });
  if (!review) notFound();
  const result = readResult(review.resultJson);
  const band = riskBand(review.riskScore);
  const open = result.findings.filter((f) => f.status !== "pass");
  const top = topPoints(result.findings);
  const deal = result.deal;

  return (
    <main className="report">
      <div className="no-print" style={{ display: "flex", justifyContent: "flex-end", marginBottom: "var(--space-5)" }}>
        <PrintButton />
      </div>
      <img src="/brand/thenudge-wordmark-brown.png" alt="The/Nudge" style={{ height: 18, marginBottom: "var(--space-5)" }} />
      <span className="kicker">Contract review report</span>
      <h1>{review.document.title}</h1>
      <p className="muted" style={{ fontSize: "var(--text-sm)" }}>
        {contractTypeLabel(result.contractType)} · {review.document.pageCount} pages · reviewed {formatDate(review.createdAt)}
      </p>

      <div className="risk" style={{ margin: "var(--space-5) 0" }}>
        <div className="risk__score">
          {review.riskScore}
          <small>/100</small>
        </div>
        <div>
          <span className={`badge badge--${band.tone}`}>{band.label}</span>
          <div className="risk__counts" style={{ marginTop: "var(--space-2)" }}>
            <span>
              <b>{result.findings.filter((f) => f.status === "issue").length}</b> issues
            </span>
            <span>
              <b>{result.findings.filter((f) => f.status === "warning").length}</b> to check
            </span>
            <span>
              <b>{result.findings.filter((f) => f.status === "pass").length}</b> passed
            </span>
          </div>
        </div>
      </div>

      <h2>Summary</h2>
      <p style={{ fontSize: "var(--text-sm)", maxWidth: "none" }}>{result.summary}</p>

      {deal && deal.escalate.length > 0 && (
        <div className="escalate" style={{ margin: "var(--space-4) 0" }}>
          <span className="kicker">Escalate before signing</span>
          <ul className="escalate__list" style={{ marginTop: "var(--space-2)" }}>
            {deal.escalate.map((e) => (
              <li key={e.key}>{e.reason}</li>
            ))}
          </ul>
        </div>
      )}

      {top.length > 0 && (
        <>
          <h2>Start here</h2>
          <ol style={{ fontSize: "var(--text-sm)", paddingLeft: "var(--space-5)" }}>
            {top.map((f) => (
              <li key={f.id} style={{ marginBottom: "var(--space-1)" }}>
                {f.title} <SeverityBadge severity={f.severity} />
                {f.page ? <span className="micro"> p.{f.page}</span> : null}
              </li>
            ))}
          </ol>
        </>
      )}

      {deal && (
        <div className="terms" style={{ marginTop: "var(--space-4)" }}>
          <div className="term">
            <div className="term__label">Our role</div>
            <div className="term__value">{deal.role ? deal.role.label : "Not clear: confirm"}</div>
          </div>
          <div className="term">
            <div className="term__label">Whose paper</div>
            <div className="term__value">{deal.paper.kind === "theirs" ? "Not one of our templates" : deal.paper.templateTitle}</div>
          </div>
          <div className="term">
            <div className="term__label">Source of funds</div>
            <div className="term__value">{deal.funds.length ? deal.funds.map((f) => f.label.split(":")[0]).join("; ") : "Not stated"}</div>
          </div>
        </div>
      )}
      {result.keyTerms.length > 0 && (
        <div className="terms" style={{ marginTop: "var(--space-4)" }}>
          {result.keyTerms.map((k, i) => (
            <div className="term" key={i}>
              <div className="term__label">{k.label}</div>
              <div className="term__value">{k.value}</div>
            </div>
          ))}
        </div>
      )}

      {SECTIONS.map(({ key, title }) => {
        const fs = open.filter((f) => f.check === key);
        if (!fs.length) return null;
        return (
          <section key={key}>
            <h2>
              {title} <span className="faint num">({fs.length})</span>
            </h2>
            {fs.map((f) => (
              <div className="r-finding" key={f.id}>
                <h4>
                  <StatusIcon status={f.status} className="finding__icon" /> {f.title} <SeverityBadge severity={f.severity} />
                  {f.page ? <span className="micro">p.{f.page}</span> : null}
                </h4>
                <p>{f.detail}</p>
                {f.quote && <p className="r-quote">“{f.quote}”</p>}
                {f.recommendation && (
                  <p>
                    <b style={{ fontWeight: 500 }}>Recommendation:</b> {f.recommendation}
                  </p>
                )}
                {f.reference && <p className="finding__ref">{f.reference}</p>}
              </div>
            ))}
          </section>
        );
      })}

      <p className="disclaimer">
        Generated by The/Nudge contract review tool. Automated checks flag points to confirm and are not legal advice. Passed checks are omitted from this report.
      </p>
    </main>
  );
}

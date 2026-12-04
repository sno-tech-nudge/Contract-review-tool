"use client";

import { ChevronRight } from "lucide-react";
import type { EntityProfile } from "@/lib/contracts/entity-profiles";

// The signing entity's constitution, shown on the review's overview so the
// reviewer can see what the entity is allowed to do while reading the contract.

export function EntityProfileCard({ profile, checks, onOpenChecks }: { profile: EntityProfile; checks: { total: number; issues: number; warnings: number }; onOpenChecks: () => void }) {
  return (
    <div className="block">
      <div className="block__head">
        <span className="kicker">Signing entity</span>
        <span className="caption">From its constitution (MoA and AoA)</span>
      </div>
      <div className="terms">
        <div className="term">
          <div className="term__label">Registered name</div>
          <div className="term__value">
            {profile.legalName}
            {profile.formerNames?.length ? <span className="caption"> (formerly {profile.formerNames.join(", ")})</span> : null}
          </div>
        </div>
        <div className="term">
          <div className="term__label">Legal form</div>
          <div className="term__value">{profile.kind}</div>
        </div>
        {profile.cin && (
          <div className="term">
            <div className="term__label">CIN</div>
            <div className="term__value">{profile.cin}</div>
          </div>
        )}
        <div className="term">
          <div className="term__label">Registered office</div>
          <div className="term__value">{profile.registeredOffice}</div>
        </div>
      </div>
      <p className="summary entity-purpose">{profile.purpose}</p>
      <details className="entity-limits">
        <summary>
          <ChevronRight size={14} aria-hidden /> What its MoA and AoA allow and forbid
        </summary>
        <div className="kicker">Objects</div>
        <ul>
          {profile.objects.map((o) => (
            <li key={o}>{o}</li>
          ))}
        </ul>
        <div className="kicker">Limits</div>
        <ul>
          {profile.limits.map((l) => (
            <li key={l.title}>
              <b>{l.title}.</b> {l.text} <span className="caption">{l.source}</span>
            </li>
          ))}
        </ul>
        <p className="caption">Read from: {profile.sources}.</p>
      </details>
      {checks.total > 0 && (
        <button className="btn btn--ghost btn--sm" onClick={onOpenChecks}>
          {checks.total} checks against its constitution · {checks.issues} to fix, {checks.warnings} to check
        </button>
      )}
    </div>
  );
}

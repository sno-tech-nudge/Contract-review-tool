"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, Save, Trash2 } from "lucide-react";
import { CLAUSE_TYPES, CLAUSE_TYPE_KEYS, CONTRACT_TYPES, CONTRACT_TYPE_KEYS } from "@/lib/contracts/types";
import { ENTITIES, ENTITY_KEYS } from "@/lib/contracts/entities";
import { DocumentViewer } from "@/components/viewer/DocumentViewer";
import { SplitPane } from "@/components/SplitPane";
import type { Focus } from "@/components/viewer/match";
import { useToast } from "@/components/Toast";
import { formatDate, formatSize } from "@/components/ui";
import { CONTRACT_STATUSES } from "@/lib/contracts/status";

type Doc = {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  contractType: string;
  entity: string;
  counterparty: string;
  tags: string;
  isTemplate: boolean;
  notes: string;
  status: string;
  expiresOn: string;
  expirySource: string; // stated | term | person | none
  expiryQuote: string;
  expiryPage: number;
  pageCount: number;
  scanned: boolean;
  size: number;
  createdAt: string;
  text: string;
};

export function RepositoryDocument({ doc, clauses }: { doc: Doc; clauses: { id: string; heading: string; text: string; clauseType: string; page: number }[] }) {
  const router = useRouter();
  const toast = useToast();
  const initial = { title: doc.title, contractType: doc.contractType, entity: doc.entity, counterparty: doc.counterparty, tags: doc.tags, isTemplate: doc.isTemplate, notes: doc.notes, status: doc.status, expiresOn: doc.expiresOn };
  const [form, setForm] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [clauseTypes, setClauseTypes] = useState<Record<string, string>>(() => Object.fromEntries(clauses.map((c) => [c.id, c.clauseType])));

  // Correcting a clause's type also teaches the clause classifier.
  const relabel = async (id: string, clauseType: string) => {
    const before = clauseTypes[id];
    setClauseTypes((t) => ({ ...t, [id]: clauseType }));
    const res = await fetch(`/api/clauses/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clauseType }) });
    if (res.ok) toast("Clause type corrected. The tool learns from this for future contracts.");
    else {
      setClauseTypes((t) => ({ ...t, [id]: before }));
      toast("Could not save the clause type", "error");
    }
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const save = async () => {
    setSaving(true);
    const res = await fetch(`/api/repository/${doc.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    setSaving(false);
    if (res.ok) {
      toast("Changes saved");
      router.refresh();
    } else toast((await res.json().catch(() => ({}))).error ?? "Could not save changes", "error");
  };

  const remove = async () => {
    if (!confirm(`Remove "${doc.title}" from the repository? Future reviews will no longer compare against it.`)) return;
    const res = await fetch(`/api/repository/${doc.id}`, { method: "DELETE" });
    if (res.ok) {
      toast("Removed from the repository");
      router.push("/repository");
      router.refresh();
    } else toast("Could not remove this contract", "error");
  };

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  return (
    <div className="docdetail">
      <SplitPane
        storageKey="contract-review.split"
        left={<DocumentViewer documentId={doc.id} fileName={doc.fileName} mimeType={doc.mimeType} text={doc.text} focus={focus} />}
        right={
      <section className="side">
        <div className="side__body">
          <Link href="/repository" className="micro" style={{ display: "inline-flex", alignItems: "center", gap: 6, textDecoration: "none", marginBottom: "var(--space-3)" }}>
            <ArrowLeft size={13} /> Repository
          </Link>
          <h1 className="side__title" style={{ marginTop: 0 }}>
            {doc.title}
          </h1>
          <div className="side__meta">
            <span className="num">{doc.pageCount} pages</span>·<span className="num">{formatSize(doc.size)}</span>·<span>Added {formatDate(doc.createdAt)}</span>
            {doc.scanned && (
              <span className="badge badge--gold" title="Text was recognised from a scanned image, so quotes may contain small errors. Clicking a finding opens its page rather than highlighting the words.">
                Scanned · text by OCR
              </span>
            )}
          </div>

          <div className="block" style={{ marginTop: "var(--space-5)" }}>
            <div className="sechead">
              <h2 style={{ fontSize: "var(--text-base)" }}>Details</h2>
            </div>
            <div className="form-grid">
              <label className="field full">
                <span className="field__label">Title</span>
                <input className="input" value={form.title} onChange={(e) => set("title", e.target.value)} />
              </label>
              <label className="field">
                <span className="field__label">Contract type</span>
                <select className="select" value={form.contractType} onChange={(e) => set("contractType", e.target.value)}>
                  {CONTRACT_TYPE_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {CONTRACT_TYPES[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Entity</span>
                <select className="select" value={form.entity} onChange={(e) => set("entity", e.target.value)}>
                  <option value="">Not set</option>
                  {ENTITY_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {ENTITIES[k].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Counterparty</span>
                <input className="input" value={form.counterparty} placeholder="e.g. Horizon Foundation" onChange={(e) => set("counterparty", e.target.value)} />
              </label>
              <label className="field">
                <span className="field__label">Status</span>
                <select className="select" value={form.status} onChange={(e) => set("status", e.target.value)}>
                  <option value="">Not given</option>
                  {Object.entries(CONTRACT_STATUSES).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field full">
                <span className="field__label">Expires</span>
                <input className="input" type="date" value={form.expiresOn} onChange={(e) => set("expiresOn", e.target.value)} style={{ maxWidth: 220 }} />
                <span className="field__help">
                  {form.expiresOn !== doc.expiresOn
                    ? "Set by the team once you save."
                    : doc.expirySource === "stated"
                      ? "The end date stated in the contract."
                      : doc.expirySource === "term"
                        ? "Worked out from the start date and the term in the contract."
                        : doc.expirySource === "person"
                          ? "Set by the team."
                          : "The contract does not state an end date. Add one if you know it."}
                  {form.expiresOn === doc.expiresOn && doc.expiryQuote && (doc.expirySource === "stated" || doc.expirySource === "term") && (
                    <>
                      {" "}
                      <button type="button" className="link-button" onClick={() => setFocus({ quote: doc.expiryQuote, page: doc.expiryPage || undefined, nonce: Date.now() })}>
                        Show where
                      </button>
                    </>
                  )}
                </span>
              </label>
              <label className="field full">
                <span className="field__label">Tags</span>
                <input className="input" value={form.tags} placeholder="e.g. livelihoods, 2025, signed" onChange={(e) => set("tags", e.target.value)} />
                <span className="field__help">Separate with commas.</span>
              </label>
              <label className="field full">
                <span className="field__label">Notes</span>
                <textarea className="textarea" value={form.notes} placeholder="Context for colleagues, e.g. negotiated positions" onChange={(e) => set("notes", e.target.value)} />
              </label>
              <label className="check full">
                <input type="checkbox" checked={form.isTemplate} onChange={(e) => set("isTemplate", e.target.checked)} />
                Approved template: preferred as the standard when comparing and suggesting wording
              </label>
            </div>
            <div style={{ display: "flex", gap: "var(--space-2)", marginTop: "var(--space-4)" }}>
              <button className="btn btn--sm" onClick={save} disabled={!dirty || saving}>
                <Save /> {saving ? "Saving…" : "Save changes"}
              </button>
              <button className="btn btn--danger btn--sm" onClick={remove} style={{ marginLeft: "auto" }}>
                <Trash2 /> Remove
              </button>
            </div>
          </div>

          <div className="block">
            <div className="sechead">
              <h2 style={{ fontSize: "var(--text-base)" }}>Indexed clauses</h2>
              <span className="micro num">{clauses.length}</span>
            </div>
            <p className="caption" style={{ marginTop: 0 }}>
              These are what new contracts are compared against. Click one to see it in the document; fix a wrong type with its picker, and the tool learns from it.
            </p>
            <ul className="clausemap clausemap--wide">
              {clauses.map((c, i) => (
                <li key={c.id} className="cm-row">
                  <button
                    onClick={() => {
                      setActive(c.id);
                      setFocus({ quote: c.text.slice(0, 200), page: c.page, nonce: Date.now() });
                    }}
                    style={active === c.id ? { background: "var(--taupe-100)" } : undefined}
                  >
                    <span className="cm-idx">{i + 1}</span>
                    <span style={{ minWidth: 0 }}>
                      <span className="cm-name" style={{ display: "block" }}>
                        {c.heading}
                      </span>
                      <span className="cm-type">p.{c.page}</span>
                    </span>
                  </button>
                  <select className="select cm-type-pick" value={clauseTypes[c.id]} onChange={(e) => relabel(c.id, e.target.value)} aria-label={`Clause type for ${c.heading}`}>
                    {CLAUSE_TYPE_KEYS.map((k) => (
                      <option key={k} value={k}>
                        {CLAUSE_TYPES[k].label}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
        }
      />
    </div>
  );
}

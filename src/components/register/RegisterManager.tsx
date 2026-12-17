"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { FileUp, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { ENTITIES, ENTITY_KEYS, entityLabel } from "@/lib/contracts/entities";
import { NATURES, STATUSES, natureLabel, type RegisterRecord } from "@/lib/register/match";
import { readRegisterCsv, type ParsedRegister } from "@/lib/register/csv";
import { useToast } from "@/components/Toast";
import { ExpiryDate, StatusBadge, expiryTitle } from "@/components/ContractStatus";
import { notYetSigned } from "@/lib/contracts/status";
import { expiryState } from "@/lib/contracts/expiry";

export type RegisterItem = RegisterRecord & {
  onFile: boolean; // the register points at a signed copy
  repository: { id: string; title: string } | null; // the contract stored in the repository
  review: { id: string; title: string } | null; // a review of it
  expiry: { date: string; from: string } | null; // from: register, or how the stored contract's date was found
  updatedAt: string;
};

type Show = "all" | "missing" | "not-stored" | "not-signed" | "ending";

const EMPTY: Omit<RegisterRecord, "id"> = { source: "", asOf: "", programme: "", counterparty: "", aliases: "", purpose: "", nature: "subgrant", status: "signed", expiresOn: "", entity: "", donor: "", contractFile: "", remarks: "" };


export function RegisterManager({ items, canEdit }: { items: RegisterItem[]; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [entity, setEntity] = useState("all");
  const [programme, setProgramme] = useState("all");
  const [show, setShow] = useState<Show>("all");
  const [editing, setEditing] = useState<(Omit<RegisterRecord, "id"> & { id?: string }) | null>(null);
  const [importing, setImporting] = useState(false);

  const programmes = useMemo(() => [...new Set(items.map((i) => i.programme).filter(Boolean))].sort(), [items]);
  const sources = useMemo(() => [...new Set(items.map((i) => [i.source, i.asOf].filter(Boolean).join(", ")).filter(Boolean))], [items]);
  const stats = {
    total: items.length,
    signed: items.filter((i) => i.status === "signed").length,
    notSigned: items.filter((i) => notYetSigned(i.status)).length,
    missing: items.filter((i) => !i.onFile && !notYetSigned(i.status)).length,
    ending: items.filter((i) => i.expiry && expiryState(i.expiry.date)).length,
    stored: items.filter((i) => i.repository).length,
  };

  const shown = items.filter((i) => {
    if (entity !== "all" && (entity === "none" ? i.entity : i.entity !== entity)) return false;
    if (programme !== "all" && i.programme !== programme) return false;
    if (show === "missing" && (i.onFile || notYetSigned(i.status))) return false;
    if (show === "not-stored" && i.repository) return false;
    if (show === "not-signed" && !notYetSigned(i.status)) return false;
    if (show === "ending" && !(i.expiry && expiryState(i.expiry.date))) return false;
    const q = query.trim().toLowerCase();
    return !q || [i.counterparty, i.aliases, i.programme, i.purpose, i.donor, i.contractFile, i.remarks].join(" ").toLowerCase().includes(q);
  });

  const remove = async (i: RegisterItem) => {
    if (!confirm(`Remove ${i.counterparty}${i.entity ? ` (${entityLabel(i.entity)})` : ""} from the register?`)) return;
    const res = await fetch(`/api/register/${i.id}`, { method: "DELETE" });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return toast(json.error ?? "Could not remove it", "error");
    toast("Removed from the register");
    router.refresh();
  };

  return (
    <main className="page">
      <div className="pagehead-row" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: "var(--space-5)", flexWrap: "wrap", marginBottom: "var(--space-6)" }}>
        <div>
          <span className="kicker">Register</span>
          <h1 className="page-title">Contract register</h1>
          <p className="lead">
            The team&apos;s record of each programme&apos;s contracts: who they are with, what for, which entity signs and who funds them. Reviews recognise these counterparties and check the contract against this record.
          </p>
        </div>
        {canEdit && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
            <button className="btn btn--ghost" onClick={() => setEditing({ ...EMPTY, source: items[0]?.source ?? "", asOf: items[0]?.asOf ?? "" })}>
              <Plus /> Add a contract
            </button>
            <button className="btn" onClick={() => setImporting(true)}>
              <FileUp /> Import a register
            </button>
          </div>
        )}
      </div>

      <div className="repo-stats">
        <div className="repo-stat">
          <div className="repo-stat__value">{stats.total}</div>
          <div className="repo-stat__label">Contracts in the register</div>
        </div>
        <div className="repo-stat">
          <div className="repo-stat__value">{stats.signed}</div>
          <div className="repo-stat__label">Signed & approved · {stats.notSigned} not signed yet</div>
        </div>
        <div className="repo-stat">
          <div className="repo-stat__value">{stats.missing}</div>
          <div className="repo-stat__label">Signed with no signed copy on record</div>
        </div>
        <div className="repo-stat">
          <div className="repo-stat__value">{stats.stored}</div>
          <div className="repo-stat__label">Stored in the repository</div>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty">
          <h3>No register yet</h3>
          <p>
            Import a programme&apos;s contract database as CSV (from Excel or Google Sheets: File, Download, CSV). It needs a column naming the counterparty; programme, purpose, nature, status, entity, donor and contract link are read when present.
          </p>
        </div>
      ) : (
        <>
          <div className="entity-filter" role="group" aria-label="Entity">
            {[["all", "All entities"], ...ENTITY_KEYS.map((k) => [k, ENTITIES[k].label]), ["none", "Not set"]].map(([key, label]) => (
              <button key={key} className="chip" aria-pressed={entity === key} onClick={() => setEntity(key)}>
                {label} <span className="num">{key === "all" ? items.length : items.filter((i) => (key === "none" ? !i.entity : i.entity === key)).length}</span>
              </button>
            ))}
          </div>
          <div className="toolbar">
            <div className="search" style={{ flex: 1, minWidth: 220, maxWidth: 440 }}>
              <Search />
              <input className="input" placeholder="Search counterparties, donors and files" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the register" />
            </div>
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              <select className="select" style={{ width: "auto" }} value={programme} onChange={(e) => setProgramme(e.target.value)} aria-label="Programme">
                <option value="all">All programmes</option>
                {programmes.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
              <select className="select" style={{ width: "auto" }} value={show} onChange={(e) => setShow(e.target.value as Show)} aria-label="Show">
                <option value="all">Every contract</option>
                <option value="missing">No signed copy on record</option>
                <option value="not-stored">Not in the repository</option>
                <option value="not-signed">Not signed yet</option>
                <option value="ending">Expired or ending within 60 days ({stats.ending})</option>
              </select>
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="empty">
              <h3>No matches</h3>
              <p>Try another search or filter.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table register-table">
                <thead>
                  <tr>
                    <th>Counterparty</th>
                    <th>Programme</th>
                    <th>Nature</th>
                    <th>Entity</th>
                    <th>Donor</th>
                    <th>Status</th>
                    <th>Expires</th>
                    <th>Contract</th>
                    {canEdit && <th aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((i) => (
                    <tr key={i.id}>
                      <td>
                        {i.counterparty}
                        {i.aliases && <div className="caption">Also {i.aliases.split(";").filter(Boolean).join(", ")}</div>}
                      </td>
                      <td className="muted">
                        {i.programme || "–"}
                        {i.purpose && i.purpose !== i.programme && <div className="caption">{i.purpose}</div>}
                      </td>
                      <td className="muted">{natureLabel(i.nature)}</td>
                      <td className="muted">{i.entity ? entityLabel(i.entity) : "–"}</td>
                      <td className="muted">{i.donor || "–"}</td>
                      <td>
                        <StatusBadge status={i.status} />
                      </td>
                      <td>
                        <ExpiryDate date={i.expiry?.date ?? ""} title={i.expiry?.from === "register" ? "From the register" : expiryTitle(i.expiry?.from ?? "")} />
                        {i.expiry && i.expiry.from !== "register" && <div className="caption">From the contract</div>}
                      </td>
                      <td className="register-table__contract">
                        {i.repository ? (
                          <Link className="rowlink" href={`/repository/${i.repository.id}`}>
                            In the repository
                          </Link>
                        ) : i.onFile ? (
                          <span className="muted" title={i.contractFile}>
                            On record, not stored here
                          </span>
                        ) : notYetSigned(i.status) ? (
                          <span className="muted">Not signed yet</span>
                        ) : (
                          <span className="badge badge--clay">No signed copy</span>
                        )}
                        {i.review && (
                          <div>
                            <Link className="rowlink caption" href={`/review/${i.review.id}`}>
                              Reviewed
                            </Link>
                          </div>
                        )}
                        {i.remarks && !/^(\*|missing)$/i.test(i.remarks) && <div className="caption">{i.remarks}</div>}
                      </td>
                      {canEdit && (
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button className="btn btn--ghost btn--icon btn--sm" aria-label={`Edit ${i.counterparty}`} onClick={() => setEditing(i)}>
                            <Pencil />
                          </button>
                          <button className="btn btn--ghost btn--icon btn--sm" aria-label={`Remove ${i.counterparty}`} onClick={() => remove(i)}>
                            <Trash2 />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {sources.length > 0 && <p className="caption">From {sources.join("; ")}.</p>}
        </>
      )}

      {editing && <EntryEditor entry={editing} onClose={() => setEditing(null)} onSaved={() => (setEditing(null), router.refresh())} />}
      {importing && <ImportDialog existing={sources} onClose={() => setImporting(false)} onDone={() => (setImporting(false), router.refresh())} />}
    </main>
  );
}

function EntryEditor({ entry, onClose, onSaved }: { entry: Omit<RegisterRecord, "id"> & { id?: string }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(entry);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async () => {
    setSaving(true);
    const res = await fetch(entry.id ? `/api/register/${entry.id}` : "/api/register", {
      method: entry.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry: form }),
    });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return toast(json.error ?? "Could not save it", "error");
    toast(entry.id ? "Saved" : "Added to the register");
    onSaved();
  };

  const text = (k: keyof typeof form, label: string, placeholder = "", full = false) => (
    <label className={`field${full ? " full" : ""}`}>
      <span className="field__label">{label}</span>
      <input className="input" value={String(form[k] ?? "")} placeholder={placeholder} onChange={set(k)} />
    </label>
  );

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="entry-title" style={{ maxWidth: 680 }}>
        <div className="modal__head">
          <h3 id="entry-title">{entry.id ? `Edit ${entry.counterparty}` : "Add a contract to the register"}</h3>
          <button className="btn btn--ghost btn--icon" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="modal__body form-grid">
          {text("counterparty", "Counterparty", "e.g. Kestrel Learning Foundation")}
          {text("aliases", "Other names", "Separate with semicolons")}
          {text("programme", "Programme", "e.g. Incubator")}
          {text("purpose", "Purpose", "e.g. Incubator cohort")}
          <label className="field">
            <span className="field__label">Nature</span>
            <select className="select" value={form.nature} onChange={set("nature")}>
              {Object.entries(NATURES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">Status</span>
            <select className="select" value={form.status} onChange={set("status")}>
              <option value="">Not given</option>
              {Object.entries(STATUSES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field__label">Expires</span>
            <input className="input" type="date" value={form.expiresOn} onChange={set("expiresOn")} />
          </label>
          <label className="field">
            <span className="field__label">Entity</span>
            <select className="select" value={form.entity} onChange={set("entity")}>
              <option value="">Not given</option>
              {ENTITY_KEYS.map((k) => (
                <option key={k} value={k}>
                  {ENTITIES[k].label}
                </option>
              ))}
            </select>
          </label>
          {text("donor", "Donor", "Who funds it")}
          {text("contractFile", "Signed contract", "File name or link text", true)}
          {text("remarks", "Remarks", "", true)}
          {text("source", "Register", "e.g. Incubator contract database")}
          {text("asOf", "As of", "e.g. June 2026")}
        </div>
        <div className="modal__foot">
          <button className="btn btn--ghost btn--sm" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--sm" onClick={save} disabled={saving || !form.counterparty.trim()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportDialog({ existing, onClose, onDone }: { existing: string[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [source, setSource] = useState("");
  const [asOf, setAsOf] = useState("");
  const [saving, setSaving] = useState(false);
  const preview: ParsedRegister | null = csv ? readRegisterCsv(csv, { source, asOf }) : null;
  const replacing = existing.some((s) => s.split(", ")[0] === source.trim());

  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) return toast("Choose a CSV file. In Excel or Google Sheets: File, Download, CSV.", "error");
    setCsv(await file.text());
    setFileName(file.name);
    if (!source) setSource(file.name.replace(/\.csv$/i, "").replace(/[_-]+/g, " ").trim());
  };

  const submit = async () => {
    setSaving(true);
    const res = await fetch("/api/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ csv, source, asOf }) });
    const json = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return toast(json.error ?? "Could not import it", "error");
    toast(`Imported ${json.imported} contracts${json.replaced ? `, replacing ${json.replaced}` : ""}`);
    onDone();
  };

  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="import-title" style={{ maxWidth: 620 }}>
        <div className="modal__head">
          <h3 id="import-title">Import a contract register</h3>
          <button className="btn btn--ghost btn--icon" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="modal__body">
          <p className="caption" style={{ margin: 0 }}>
            A CSV with one row per contract and a header row. Columns are matched by name: With or Counterparty, Programme, Purpose, Contract link, Nature, Status (draft, under review, signing, signed), Expiry or End date, Entity (NLF, AIC), Donor, Remarks. Importing again under the same register name replaces its rows.
          </p>
          <div style={{ display: "flex", gap: "var(--space-3)", alignItems: "center" }}>
            <button className="btn btn--ghost btn--sm" onClick={() => input.current?.click()}>
              <FileUp /> {fileName ? "Choose another file" : "Choose a CSV file"}
            </button>
            {fileName && <span className="caption">{fileName}</span>}
            <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ""))} />
          </div>
          <div className="form-grid">
            <label className="field">
              <span className="field__label">Register name</span>
              <input className="input" value={source} placeholder="e.g. Incubator contract database" onChange={(e) => setSource(e.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">As of</span>
              <input className="input" value={asOf} placeholder="e.g. June 2026" onChange={(e) => setAsOf(e.target.value)} />
            </label>
          </div>
          {preview && (
            <div className="register-preview">
              <strong>{preview.rows.length} contracts found</strong>
              {preview.rows.length > 0 && (
                <div className="caption">
                  {new Set(preview.rows.map((r) => r.counterparty)).size} counterparties · {preview.rows.filter((r) => r.entity === "nudge").length} The/Nudge, {preview.rows.filter((r) => r.entity === "delta").length} AIC delta, {preview.rows.filter((r) => !r.entity).length} not given
                </div>
              )}
              <div className="caption">Columns read: {Object.entries(preview.columns).map(([k, v]) => `${v} as ${k === "contractFile" ? "contract" : k}`).join(", ") || "none"}.</div>
              {preview.ignored.length > 0 && <div className="caption">Not used: {preview.ignored.join(", ")}.</div>}
              {replacing && <div className="caption">This replaces the rows imported earlier as &quot;{source.trim()}&quot;.</div>}
            </div>
          )}
        </div>
        <div className="modal__foot">
          <button className="btn btn--ghost btn--sm" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn--sm" onClick={submit} disabled={saving || !preview?.rows.length || !source.trim()}>
            {saving ? "Importing…" : "Import"}
          </button>
        </div>
      </div>
    </div>
  );
}

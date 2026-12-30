"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, CircleMinus, X } from "lucide-react";
import { ContractLoader } from "@/components/ContractLoader";
import { useToast } from "@/components/Toast";
import { contractTypeLabel } from "@/lib/contracts/types";
import type { IntakeResult } from "@/lib/intake/place";
import { unpack, type IntakeFile, type Picked } from "@/lib/intake/unpack";
import { describeOcr, recogniseScannedPages } from "@/lib/ocr-client";
import { submitContract, UploadFailure } from "@/lib/upload-client";

// Adds whole folders: unpacks them in the browser, sends each file to
// /api/intake, which sorts it into the repository or the clause library, and
// shows where everything went. It lives in the layout, so it carries on while
// people move around the tool.

type State = "queued" | "reading" | "sending" | "repository" | "library" | "duplicate" | "skipped" | "error";
type Item = { key: string; path: string; name: string; state: State; note?: string; docId?: string; file?: IntakeFile; canForce?: boolean };

const IntakeContext = createContext<(picked: Picked[] | Promise<Picked[]>, direct: boolean) => void>(() => {});
export const useIntake = () => useContext(IntakeContext);

const LANES = 2; // files in progress at once
const SHOWN = 150; // rows drawn; a drive can hold thousands
const ORDER: Record<State, number> = { reading: 0, sending: 0, error: 1, repository: 2, library: 2, skipped: 3, duplicate: 4, queued: 5 };
const working = (s: State) => s === "queued" || s === "reading" || s === "sending";

async function digest(file: File): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function IntakeProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState<Item[]>([]);
  const [opening, setOpening] = useState(false);
  const [ignored, setIgnored] = useState(0);
  const queue = useRef<Item[]>([]);
  const lanes = useRef(0);
  const direct = useRef(false);
  const force = useRef(new Set<string>());
  const seen = useRef(new Map<string, string>()); // content already sent from this folder, and its path
  const ocrTurn = useRef<Promise<unknown>>(Promise.resolve()); // text recognition is heavy: one file at a time
  const placed = useRef(0);
  const serial = useRef(0);

  const update = useCallback((key: string, patch: Partial<Item>) => setItems((all) => all.map((x) => (x.key === key ? { ...x, ...patch } : x))), []);

  const one = useCallback(
    async (item: Item) => {
      const forced = force.current.has(item.key);
      let hash: string | null = null;
      try {
        update(item.key, { state: "reading", note: "Opening" });
        const file = await item.file!.load();
        hash = await digest(file);
        const copyOf = hash ? seen.current.get(hash) : undefined;
        if (copyOf && copyOf !== item.path) return update(item.key, { state: "duplicate", note: `Same file as ${copyOf}` });
        if (hash) seen.current.set(hash, item.path);

        let ocrPages: (string | null)[] | null = null;
        const turn = ocrTurn.current.then(() => recogniseScannedPages(file, (p) => update(item.key, { note: describeOcr(p) })));
        ocrTurn.current = turn.catch(() => undefined);
        try {
          ocrPages = await turn;
        } catch (e) {
          console.warn("Text recognition failed", e);
        }

        update(item.key, { state: "sending", note: "Reading and sorting" });
        const r = await submitContract<IntakeResult>("/api/intake", file, { path: item.path, ...(forced ? { force: "true" } : {}) }, direct.current, ocrPages, () => update(item.key, { note: "Trying again" }));
        if (r.placed === "repository") update(item.key, { state: "repository", docId: r.id, note: contractTypeLabel(r.contractType) });
        else if (r.placed === "duplicate") update(item.key, { state: "duplicate", docId: r.id, note: r.detail });
        else if (r.placed === "library") update(item.key, { state: "library", note: r.detail });
        else {
          if (hash) seen.current.delete(hash);
          update(item.key, { state: "skipped", note: r.detail, canForce: r.canForce });
        }
        if ((r.placed === "repository" || r.placed === "library") && ++placed.current % 10 === 0) router.refresh();
      } catch (e) {
        if (hash) seen.current.delete(hash);
        const message = e instanceof Error ? e.message : "This file could not be added.";
        update(item.key, { state: "error", note: message });
        // nothing else will get through until they sign in again
        if (e instanceof UploadFailure && /sign-in has ended/i.test(message)) {
          const left = new Set(queue.current.splice(0).map((x) => x.key));
          setItems((all) => all.map((x) => (left.has(x.key) ? { ...x, state: "error", note: "Not sent: sign in again, then try this file again." } : x)));
        }
      }
    },
    [router, update]
  );

  const run = useCallback(() => {
    while (lanes.current < LANES && queue.current.length) {
      lanes.current++;
      void (async () => {
        for (let next = queue.current.shift(); next; next = queue.current.shift()) await one(next);
        lanes.current--;
        if (!lanes.current) router.refresh();
      })();
    }
  }, [one, router]);

  const add = useCallback(
    (picked: Picked[] | Promise<Picked[]>, directUpload: boolean) => {
      direct.current = directUpload;
      setOpening(true);
      void (async () => {
        try {
          const { files, skipped, ignored: hidden } = await unpack(await picked);
          if (!files.length && !skipped.length) return toast("There are no files in that folder", "error");
          // what the repository already has is not sent again
          let known: Record<number, string> = {};
          try {
            const res = await fetch("/api/intake/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: files.map((f) => ({ name: f.name, size: f.size })) }) });
            if (res.ok) known = ((await res.json()) as { known: Record<number, string> }).known;
          } catch {
            // only a shortcut: the server also checks each file
          }
          const fresh: Item[] = files.map((f, i) => ({
            key: `in-${++serial.current}`,
            path: f.path,
            name: f.name,
            ...(known[i] ? { state: "duplicate" as const, docId: known[i], note: "Already in the repository" } : { state: "queued" as const, file: f }),
          }));
          const left: Item[] = skipped.map((s) => ({ key: `in-${++serial.current}`, path: s.path, name: s.path.split("/").pop() ?? s.path, state: "skipped", note: s.reason }));
          setIgnored((n) => n + hidden);
          setItems((all) => [...all, ...fresh, ...left]);
          queue.current.push(...fresh.filter((x) => x.state === "queued"));
          run();
        } catch (e) {
          console.error(e);
          toast("That folder could not be opened. Try adding it again", "error");
        } finally {
          setOpening(false);
        }
      })();
    },
    [run, toast]
  );

  const again = (item: Item, forced: boolean) => {
    if (forced) force.current.add(item.key);
    update(item.key, { state: "queued", note: undefined });
    queue.current.push(item);
    run();
  };

  const stop = () => {
    const left = new Set(queue.current.splice(0).map((x) => x.key));
    setItems((all) => all.filter((x) => !left.has(x.key)));
    toast(`Stopped. ${left.size} file${left.size === 1 ? "" : "s"} not added: add the folder again to carry on where it left off`);
  };

  const busy = opening || items.some((x) => working(x.state));
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const count = useMemo(() => {
    const c: Record<State, number> = { queued: 0, reading: 0, sending: 0, repository: 0, library: 0, duplicate: 0, skipped: 0, error: 0 };
    for (const x of items) c[x.state]++;
    return c;
  }, [items]);
  const rows = useMemo(() => [...items].sort((a, b) => ORDER[a.state] - ORDER[b.state]).slice(0, SHOWN), [items]);
  const left = items.filter((x) => x.state === "skipped" || x.state === "error");
  const done = items.length - count.queued - count.reading - count.sending;

  const copyLeft = async () => {
    await navigator.clipboard.writeText(left.map((x) => `${x.path}\t${x.note ?? ""}`).join("\n"));
    toast("List of files left out copied");
  };

  return (
    <IntakeContext.Provider value={add}>
      {children}
      {(opening || items.length > 0) && (
        <div className="uploads" role="region" aria-label="Adding a folder">
          <div className="uploads__head">
            <span aria-live="polite">{!items.length ? "Opening the folder…" : busy ? `Sorting files: ${done} of ${items.length} done` : `${items.length} file${items.length === 1 ? "" : "s"} sorted`}</span>
            <button onClick={() => (setItems([]), setIgnored(0), seen.current.clear())} aria-label="Close" disabled={busy}>
              <X size={16} />
            </button>
          </div>
          {items.length > 0 && (
            <div className="uploads__sum">
              <span>
                {[
                  `${count.repository} to the repository`,
                  count.library && `${count.library} to the clause library`,
                  count.duplicate && `${count.duplicate} already there`,
                  count.skipped && `${count.skipped} left out`,
                  count.error && `${count.error} failed`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {count.queued > 0 ? (
                <button className="btn btn--ghost btn--sm" onClick={stop}>
                  Stop
                </button>
              ) : (
                left.length > 0 &&
                !busy && (
                  <button className="btn btn--ghost btn--sm" onClick={copyLeft}>
                    Copy what was left out
                  </button>
                )
              )}
            </div>
          )}
          <div className="uploads__list">
            {rows.map((x) => (
              <div className="upload" key={x.key}>
                <span style={{ paddingTop: 2 }}>
                  {x.state === "repository" || x.state === "library" ? (
                    <CircleCheck size={18} color="var(--moss)" />
                  ) : x.state === "error" ? (
                    <CircleAlert size={18} color="var(--clay)" />
                  ) : x.state === "skipped" || x.state === "duplicate" ? (
                    <CircleMinus size={18} color="var(--taupe-400)" />
                  ) : (
                    <ContractLoader size="sm" stage={x.state === "sending" ? undefined : 0} label={`Adding ${x.name}`} />
                  )}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div className="upload__name" title={x.path}>
                    {x.docId ? <Link href={`/repository/${x.docId}`}>{x.name}</Link> : x.state === "library" ? <Link href="/library">{x.name}</Link> : x.name}
                  </div>
                  <div className="upload__row">
                    <span className={x.state === "error" ? "upload__err" : undefined}>
                      {x.state === "queued" ? "Waiting" : x.state === "repository" ? `Repository: ${x.note}` : x.state === "library" ? `Clause library: ${x.note}` : x.note}
                    </span>
                    {x.file && x.state === "error" && (
                      <button className="btn btn--ghost btn--sm" onClick={() => again(x, false)}>
                        Try again
                      </button>
                    )}
                    {x.file && x.state === "skipped" && x.canForce && (
                      <button className="btn btn--ghost btn--sm" onClick={() => again(x, true)}>
                        Add anyway
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
            {items.length > rows.length && <p className="caption" style={{ padding: "var(--space-3) var(--space-4)", margin: 0 }}>{`And ${items.length - rows.length} more.`}</p>}
            {ignored > 0 && !busy && <p className="caption" style={{ padding: "var(--space-3) var(--space-4)", margin: 0 }}>{`${ignored} hidden or system file${ignored === 1 ? "" : "s"} ignored.`}</p>}
          </div>
        </div>
      )}
    </IntakeContext.Provider>
  );
}

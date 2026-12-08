"use client";

// The footer on every signed-in page, with "How to use this tool": the
// standard operating procedure as a note that opens over the page. A link to
// #how-to-use opens it too.
import { useCallback, useEffect, useRef, useState } from "react";
import { BookOpen, X } from "lucide-react";
import { SOP_SECTIONS, SopContent } from "./SopContent";

const HASH = "#how-to-use";

export function SiteFooter() {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  const show = useCallback(() => {
    opener.current = document.activeElement as HTMLElement | null;
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    setOpen(false);
    if (window.location.hash === HASH) history.replaceState(null, "", window.location.pathname + window.location.search);
    opener.current?.focus();
  }, []);

  // open from a #how-to-use link
  useEffect(() => {
    const check = () => window.location.hash === HASH && show();
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, [show]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, hide]);

  const jump = (id: string) => bodyRef.current?.querySelector(`#${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <>
      <footer className="foot">
        <span>The/Nudge · Contract review</span>
        <span className="foot__note">Prepares contracts for legal review; a person signs off.</span>
        <button type="button" className="foot__link" onClick={show} aria-haspopup="dialog">
          <BookOpen aria-hidden />
          How to use this tool
        </button>
      </footer>

      {open && (
        <div className="modal-back" onClick={hide}>
          <div className="modal modal--sop" role="dialog" aria-modal="true" aria-labelledby="sop-title" onClick={(e) => e.stopPropagation()}>
            <div className="modal__head">
              <div>
                <span className="kicker">Standard operating procedure</span>
                <h3 id="sop-title">How to use the contract review tool</h3>
              </div>
              <button ref={closeRef} type="button" className="btn btn--ghost btn--icon" onClick={hide} aria-label="Close">
                <X />
              </button>
            </div>
            <nav className="sop__toc" aria-label="Sections">
              {SOP_SECTIONS.map((s) => (
                <button key={s.id} type="button" onClick={() => jump(s.id)}>
                  {s.label}
                </button>
              ))}
            </nav>
            <div className="modal__body sop__body" ref={bodyRef}>
              <SopContent />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

"use client";

import { useRef } from "react";
import { FolderUp } from "lucide-react";
import { fromInput } from "@/lib/intake/unpack";
import { useIntake } from "./IntakeProvider";

// Picks a whole folder, with everything inside it.
export function FolderButton({ direct, className = "btn btn--secondary" }: { direct: boolean; className?: string }) {
  const add = useIntake();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className={className} onClick={() => input.current?.click()} title="Every contract inside goes to the repository, every clause list to the clause library. Subfolders and .zip files are opened too.">
        <FolderUp /> Add a folder
      </button>
      <input
        ref={(el) => {
          input.current = el;
          // React has no prop for the folder picker
          el?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        multiple
        hidden
        aria-label="Choose a folder"
        onChange={(e) => {
          const picked = fromInput(e.target.files ?? []);
          e.target.value = "";
          if (picked.length) add(picked, direct);
        }}
      />
    </>
  );
}

export function DriveHint() {
  return (
    <p className="caption" style={{ margin: "var(--space-2) 0 0", maxWidth: 640 }}>
      Add a folder and the tool sorts it: contracts to the repository, clause lists to the clause library. From Google Drive, right-click the folder, choose Download, and drop the .zip here, or pick the folder in Drive for desktop.
    </p>
  );
}

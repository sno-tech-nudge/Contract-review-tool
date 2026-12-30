import type JSZip from "jszip";

// Turns what a person picks or drops (files, whole folders, .zip files, a
// Google Drive folder downloaded as .zip) into a flat list of documents the
// tool can read, plus what it left out and why. Runs in the browser: nothing
// is uploaded here, and a file is only taken out of its .zip when its turn
// comes, so a large folder does not fill the memory.

export type IntakeFile = { path: string; name: string; size: number; load: () => Promise<File> };
export type Skipped = { path: string; reason: string };
export type Unpacked = { files: IntakeFile[]; skipped: Skipped[]; ignored: number };
// A picked or dropped file with the folder path it came from.
export type Picked = { file: File; path: string };

export const INTAKE_LIMITS = { files: 5000, fileBytes: 25 * 1024 * 1024, zipBytes: 1024 * 1024 * 1024, nestedZipBytes: 200 * 1024 * 1024, zipDepth: 3 };

export const READABLE = /\.(pdf|docx|txt|xlsx|csv)$/i;
const ZIP = /\.zip$/i;
// system and lock files nobody means to upload
const HIDDEN = /(^|\/)(\.|~\$|__MACOSX\/|Thumbs\.db$|desktop\.ini$|Icon\r?$)/i;

function whyNot(path: string): string {
  const ext = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
  if (ext === "doc" || ext === "rtf" || ext === "odt" || ext === "docm" || ext === "dotx") return "An older or different Word format. Save it as .docx and add it again.";
  if (ext === "xls" || ext === "xlsm" || ext === "ods") return "A different spreadsheet format. Save it as .xlsx or .csv if it holds clauses.";
  if (["gdoc", "gsheet", "gslides", "gform"].includes(ext)) return "Only a link to a Google file. Download the folder from Google Drive as a .zip, which turns Google Docs into Word files.";
  if (["jpg", "jpeg", "png", "heic", "tif", "tiff", "gif", "webp"].includes(ext)) return "A picture. Save scanned pages as one PDF and add that.";
  if (["rar", "7z", "tar", "gz"].includes(ext)) return "Only .zip archives can be opened. Unpack it and add the folder.";
  if (["eml", "msg"].includes(ext)) return "An e-mail. Save the attached contract and add that.";
  return ext ? `.${ext} files hold no contract text the tool can read.` : "The tool cannot tell what kind of file this is.";
}

const TOO_BIG = "Larger than 25 MB.";
const nameOf = (path: string) => path.split("/").pop() ?? path;

type ZipEntry = JSZip.JSZipObject & { _data?: { uncompressedSize?: number } };

async function unpackZip(data: Blob | ArrayBuffer, at: string, depth: number, out: Unpacked) {
  const { default: Zip } = await import("jszip");
  let zip: JSZip;
  try {
    zip = await Zip.loadAsync(data);
  } catch {
    out.skipped.push({ path: at, reason: "This .zip could not be opened. It may be damaged or password-protected." });
    return;
  }
  for (const entry of Object.values(zip.files) as ZipEntry[]) {
    if (entry.dir) continue;
    const path = `${at.replace(ZIP, "")}/${entry.name.replace(/\\/g, "/")}`;
    if (HIDDEN.test(path)) {
      out.ignored++;
      continue;
    }
    const size = entry._data?.uncompressedSize ?? 0;
    if (ZIP.test(entry.name)) {
      if (depth >= INTAKE_LIMITS.zipDepth || size > INTAKE_LIMITS.nestedZipBytes) out.skipped.push({ path, reason: "A .zip too deep or too large inside another one. Unpack it and add the folder." });
      else await unpackZip(await entry.async("arraybuffer"), path, depth + 1, out);
      continue;
    }
    place(path, size, async () => new File([await entry.async("blob")], nameOf(path)), out);
  }
}

function place(path: string, size: number, load: () => Promise<File>, out: Unpacked) {
  if (!READABLE.test(path)) out.skipped.push({ path, reason: whyNot(path) });
  else if (size > INTAKE_LIMITS.fileBytes) out.skipped.push({ path, reason: TOO_BIG });
  else if (out.files.length >= INTAKE_LIMITS.files) out.skipped.push({ path, reason: `Over ${INTAKE_LIMITS.files} files at once. Add this part of the folder on its own.` });
  else out.files.push({ path, name: nameOf(path), size, load });
}

export async function unpack(picked: Picked[]): Promise<Unpacked> {
  const out: Unpacked = { files: [], skipped: [], ignored: 0 };
  for (const { file, path } of picked) {
    if (HIDDEN.test(path)) out.ignored++;
    else if (ZIP.test(file.name)) {
      if (file.size > INTAKE_LIMITS.zipBytes) out.skipped.push({ path, reason: "This .zip is over 1 GB. Unpack it and add the folder instead." });
      else await unpackZip(file, path, 1, out);
    } else place(path, file.size, async () => file, out);
  }
  return out;
}

// Files chosen with a file or folder picker.
export const fromInput = (list: FileList | File[]): Picked[] => Array.from(list).map((file) => ({ file, path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name }));

// Everything dropped on the page. Folders are read to the bottom. The entries
// must be taken from the event before anything is awaited.
export function fromDrop(data: DataTransfer): Promise<Picked[]> {
  const entries = Array.from(data.items ?? []).flatMap((i) => (i.kind === "file" ? [i.webkitGetAsEntry?.() ?? null] : []));
  const plain = fromInput(data.files);
  if (!entries.length || entries.some((e) => !e)) return Promise.resolve(plain);
  return (async () => {
    const out: Picked[] = [];
    const walk = async (entry: FileSystemEntry) => {
      const path = entry.fullPath.replace(/^\//, "");
      if (entry.isFile) {
        const file = await new Promise<File | null>((done) => (entry as FileSystemFileEntry).file(done, () => done(null)));
        if (file) out.push({ file, path });
        return;
      }
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      // readEntries gives at most 100 at a time, then an empty list
      for (;;) {
        const part = await new Promise<FileSystemEntry[]>((done) => reader.readEntries(done, () => done([])));
        if (!part.length) break;
        for (const e of part) await walk(e);
      }
    };
    for (const e of entries) await walk(e!);
    return out;
  })();
}

// A folder or a .zip needs sorting; loose documents go the ordinary way.
export const needsSorting = (picked: Picked[]) => picked.some((p) => p.path.includes("/") || ZIP.test(p.file.name));

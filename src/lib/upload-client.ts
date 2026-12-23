import { upload } from "@vercel/blob/client";

// The type storage expects for each accepted file, taken from the name: some
// browsers report an empty or unusual type (a .docx on a computer without
// Word, for example), which the private store would refuse.
const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // a legal review of the clause library
  csv: "text/csv", // the same review saved as CSV
};
const contentTypeFor = (file: File) => CONTENT_TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""] ?? (file.type || undefined);

// Sends a contract to one of the ingest routes. With direct uploads on (Vercel
// Blob configured), the file goes from the browser straight to private Blob
// storage and the route receives only its pathname; otherwise it is posted as
// a regular form. ocrPages carries text recognised from scanned pages.
export async function sendContract(
  endpoint: string,
  file: File,
  fields: Record<string, string>,
  direct: boolean,
  ocrPages: (string | null)[] | null = null
): Promise<Response> {
  if (direct) {
    const safeName = file.name.replace(/[^\w.\- ()]+/g, "_");
    const blob = await upload(`uploads/${safeName}`, file, {
      access: "private",
      handleUploadUrl: "/api/upload",
      contentType: contentTypeFor(file),
    });
    return fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blobPathname: blob.pathname, fileName: file.name, ...fields, ...(ocrPages ? { ocrPages } : {}) }),
    });
  }
  const body = new FormData();
  body.append("file", file);
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  if (ocrPages) body.append("ocrPages", JSON.stringify(ocrPages));
  return fetch(endpoint, { method: "POST", body });
}

// An upload that failed, in words a person can act on. `retryable` marks
// failures that are usually temporary (a dropped connection, a time-out, a
// server hiccup) rather than a problem with the file itself.
export class UploadFailure extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

const TOO_LARGE = "This file is too large. Files must be 25 MB or smaller.";

function failureFromSend(err: unknown): UploadFailure {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/too ?large|FileTooLarge|413/i.test(text)) return new UploadFailure(TOO_LARGE, false);
  if (/content ?type/i.test(text)) return new UploadFailure("Storage refused this kind of file. Upload a PDF, a Word file (.docx) or a text file.", false);
  if (/failed to fetch|network|load failed|aborted|offline/i.test(text)) return new UploadFailure("The connection dropped while sending the file. Check your connection and try again.", true);
  return new UploadFailure(`The file could not be sent (${err instanceof Error ? err.message : "unknown error"}). Try again.`, true);
}

function failureFromStatus(status: number, body: string): UploadFailure {
  if (status === 413) return new UploadFailure(TOO_LARGE, false);
  if (status === 401 || status === 403) return new UploadFailure("Your sign-in has ended. Sign in again, then upload the file again.", false);
  if (status === 504 || /TIMEOUT/i.test(body)) return new UploadFailure("This file took too long to process. Try again; a long or scanned contract can take a minute or two.", true);
  return new UploadFailure(`The server could not process this file (error ${status}). Try again in a minute.`, status >= 500);
}

async function submitOnce<T>(endpoint: string, file: File, fields: Record<string, string>, direct: boolean, ocrPages: (string | null)[] | null): Promise<T> {
  let res: Response;
  try {
    res = await sendContract(endpoint, file, fields, direct, ocrPages);
  } catch (err) {
    throw failureFromSend(err);
  }
  // Read the body as text first: a time-out or size limit is answered with a
  // plain page, not JSON, and must still produce a readable message.
  const body = await res.text().catch(() => "");
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(body) as Record<string, unknown>;
  } catch {
    json = null;
  }
  if (res.ok && json) return json as T;
  if (json && typeof json.error === "string") throw new UploadFailure(json.error, res.status >= 500);
  throw failureFromStatus(res.status, body);
}

// Sends a contract and returns the route's JSON. A failure that is likely to
// be temporary is tried once more before it is reported; a problem with the
// file itself (unreadable, too large, wrong type) is reported straight away.
export async function submitContract<T = Record<string, unknown>>(
  endpoint: string,
  file: File,
  fields: Record<string, string>,
  direct: boolean,
  ocrPages: (string | null)[] | null = null,
  onRetry?: () => void
): Promise<T> {
  try {
    return await submitOnce<T>(endpoint, file, fields, direct, ocrPages);
  } catch (err) {
    if (!(err instanceof UploadFailure) || !err.retryable) throw err;
    onRetry?.();
    await new Promise((r) => setTimeout(r, 1500));
    return submitOnce<T>(endpoint, file, fields, direct, ocrPages);
  }
}

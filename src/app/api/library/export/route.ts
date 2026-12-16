import { handleError } from "@/lib/api";
import { loadLibrary } from "@/lib/library/load";
import { libraryCsv } from "@/lib/library/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The whole clause library as a CSV file: full wording, where each clause
// applies and its exceptions. Anyone who can open the library can download it.
export async function GET() {
  try {
    const csv = libraryCsv(await loadLibrary());
    const date = new Date().toISOString().slice(0, 10);
    // streamed in pieces: Vercel refuses unstreamed responses over 4.5 MB,
    // and the repository's clauses grow with every contract added
    const bytes = new TextEncoder().encode(csv);
    const CHUNK = 256 * 1024;
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= bytes.length) return controller.close();
        controller.enqueue(bytes.subarray(at, at + CHUNK));
        at += CHUNK;
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="clause-library-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return handleError(err);
  }
}

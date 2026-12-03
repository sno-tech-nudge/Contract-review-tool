import { Readable } from "stream";
import { jsonError } from "@/lib/api";
import { currentUser } from "@/lib/users";
import { logLearning } from "@/lib/learning";
import { buildExport } from "@/lib/portability/bundle";

// Downloads everything as one zip (see src/lib/portability/bundle.ts). Admins
// only: it holds every contract. For very large stores use `npm run export`.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET() {
  const me = await currentUser();
  if (me?.role !== "admin") return jsonError("Only admins can export the data.", 403);
  const zip = await buildExport();
  await logLearning("team", `${me.name} downloaded a full export of the tool's data.`);
  const stream = zip.generateNodeStream({ type: "nodebuffer", streamFiles: true, compression: "DEFLATE", compressionOptions: { level: 6 } });
  const name = `contract-review-export-${new Date().toISOString().slice(0, 10)}.zip`;
  return new Response(Readable.toWeb(stream as Readable) as ReadableStream, {
    headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
  });
}

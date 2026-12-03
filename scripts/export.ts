import { writeFileSync } from "fs";
import { buildExport } from "../src/lib/portability/bundle";
import { prisma } from "../src/lib/db";

// Full export to a zip on disk: npm run export -- [out.zip] [--no-files]
// Uses DATABASE_URL (and BLOB_READ_WRITE_TOKEN for files in Blob) from .env;
// to export production, pull its variables first (vercel env pull .env.production)
// and run with them. Same contents as the admin download on the Team page.
const args = process.argv.slice(2);
const out = args.find((a) => !a.startsWith("--")) ?? `contract-review-export-${new Date().toISOString().slice(0, 10)}.zip`;

(async () => {
  const zip = await buildExport({ files: !args.includes("--no-files"), onProgress: (m) => console.log("  " + m) });
  const data = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 6 } });
  writeFileSync(out, data);
  console.log(`Wrote ${out} (${(data.length / 1024 / 1024).toFixed(1)} MB)`);
  await prisma.$disconnect();
})().catch(async (err) => {
  console.error("✖", err instanceof Error ? err.message : err);
  await prisma.$disconnect();
  process.exit(1);
});

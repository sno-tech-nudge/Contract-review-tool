import { readFileSync } from "fs";
import { importExport } from "../src/lib/portability/bundle";
import { prisma } from "../src/lib/db";

// Loads a full export into the database in DATABASE_URL (and its files into
// Blob or STORAGE_DIR): npm run import -- export.zip [--replace]
// Run `npx prisma migrate deploy` on the target first. Without --replace it
// refuses a database that already has data; --replace wipes every table first.
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("Usage: npm run import -- <export.zip> [--replace]");
  process.exit(1);
}

(async () => {
  const report = await importExport(new Uint8Array(readFileSync(file)), { replace: args.includes("--replace"), onProgress: (m) => console.log("  " + m) });
  for (const w of report.warnings) console.log("⚠ " + w);
  console.log(`Imported ${report.tables.reduce((n, t) => n + t.rows, 0)} rows in ${report.tables.length} tables and ${report.files.restored} files.`);
  await prisma.$disconnect();
})().catch(async (err) => {
  console.error("✖", err instanceof Error ? err.message : err);
  await prisma.$disconnect();
  process.exit(1);
});

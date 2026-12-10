import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { prisma } from "../src/lib/db";
import { ingestFile, titleFromFileName } from "../src/lib/contracts/ingest";
import { contractTypeLabel, type ContractType } from "../src/lib/contracts/types";
import { entityLabel } from "../src/lib/contracts/entities";
import { NATURES, natureLabel, parseEntity, parseNature } from "../src/lib/register/match";
import { parseCsv } from "../src/lib/register/csv";

// Adds a batch of signed contracts to the repository with the type the
// contract register gives them:
//   npm run repository:import -- <list.csv> [--dry-run]
// The list has a header row and one row per file:
//   file       path to the PDF, Word or text file (relative to the list), or a
//              folder holding exactly one such file
//   nature     the register's nature: subgrant, grant, service contract (vendor), MoU
//   entity     NLF / The/Nudge, AIC / AIC NCore / delta, the*spark
//   counterparty, title, tags   optional
// Each contract is stored as its nature's usual type (sub-grant and grant →
// grant agreement, service contract → service / vendor agreement, MoU → MoU)
// and, because the team chose that type, it is learnt as a confirmed example
// (the same as picking the type when uploading on the Repository page).
// A file already in the repository (same file name and size) is skipped, so
// the command can be run again after a failure. It uses DATABASE_URL and, for
// the live site, BLOB_READ_WRITE_TOKEN from the environment (README "Adding
// many contracts at once"). Scanned PDFs have no text layer and are reported:
// upload those on the Repository page, which reads them in the browser.
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const listArg = args.find((a) => !a.startsWith("--"));

const SUPPORTED = /\.(pdf|docx|txt)$/i;

// "Kestrel_NLF MOU_0a1b2c3d4e5f60718293a4b5 (1).pdf" → "Kestrel NLF MOU": drops the
// long ids and "(1)" copy numbers that downloads and form tools add.
function cleanTitle(fileName: string): string {
  return titleFromFileName(fileName.replace(/[_ ]*[0-9a-f]{24}\b/gi, "").replace(/\s*\(\d+\)/g, "")) || titleFromFileName(fileName);
}

function resolveFile(base: string, cell: string): string {
  const p = path.resolve(base, cell);
  if (!existsSync(p)) throw new Error(`not found: ${cell}`);
  if (!statSync(p).isDirectory()) return p;
  const files = readdirSync(p).filter((f) => SUPPORTED.test(f));
  if (files.length !== 1) throw new Error(`${cell} holds ${files.length} PDF, Word or text files; expected exactly one`);
  return path.join(p, files[0]);
}

async function main() {
  if (!listArg) throw new Error("Usage: npm run repository:import -- <list.csv> [--dry-run]");
  const listPath = path.resolve(listArg);
  const [header, ...rows] = parseCsv(readFileSync(listPath, "utf8")).filter((r) => r.some((c) => c.trim()));
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const at = { file: col("file"), nature: col("nature"), entity: col("entity"), counterparty: col("counterparty"), title: col("title"), tags: col("tags") };
  if (at.file < 0 || at.nature < 0 || at.entity < 0) throw new Error("The list needs the columns file, nature and entity.");

  await prisma.$connect(); // fails once, clearly, when the database is unreachable
  let added = 0, skipped = 0, failed = 0;
  for (const [i, row] of rows.entries()) {
    const cell = (k: keyof typeof at) => (at[k] >= 0 ? (row[at[k]] ?? "").trim() : "");
    const label = `row ${i + 2}`;
    try {
      const nature = parseNature(cell("nature"));
      const type = (NATURES[nature].types[0] ?? "") as ContractType | "";
      if (!type) throw new Error(`nature "${cell("nature")}" does not name a contract type`);
      const entity = parseEntity(cell("entity"));
      if (!entity) throw new Error(`entity "${cell("entity")}" is not The/Nudge, AIC delta or the*spark`);
      const file = resolveFile(path.dirname(listPath), cell("file"));
      const fileName = path.basename(file);
      const buffer = readFileSync(file);
      const what = `${fileName} → ${contractTypeLabel(type)} (${natureLabel(nature)}), ${entityLabel(entity)}`;
      if (await prisma.document.findFirst({ where: { kind: "REPOSITORY", fileName, size: buffer.length } })) {
        skipped++;
        console.log(`– ${label}: already in the repository: ${fileName}`);
        continue;
      }
      if (dryRun) {
        console.log(`· ${label}: would add ${what}`);
        continue;
      }
      const doc = await ingestFile(buffer, fileName, {
        kind: "REPOSITORY",
        title: cell("title") || cleanTitle(fileName),
        contractType: type,
        entity,
        counterparty: cell("counterparty"),
        tags: cell("tags"),
      });
      added++;
      console.log(`✔ ${label}: ${doc.title}: ${what}, ${doc.pageCount} page${doc.pageCount === 1 ? "" : "s"}`);
    } catch (err) {
      failed++;
      console.error(`✖ ${label}: ${err instanceof Error ? err.message : err}`);
    }
  }
  if (!dryRun && added) {
    await prisma.learningEvent.create({ data: { kind: "contract_type", summary: `${added} contract${added === 1 ? "" : "s"} added to the repository from a list, typed by the contract register's nature.`, userName: "" } });
  }
  console.log(`\n${dryRun ? "Dry run: nothing saved. " : ""}${added} added, ${skipped} already there, ${failed} failed.`);
  if (failed) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error("✖", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

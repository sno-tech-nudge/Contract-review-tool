import { writeFileSync, mkdirSync } from "fs";
import { knowledgeCatalogue } from "../src/lib/portability/knowledge";

// Writes the code-defined knowledge (types, rules, thresholds, prompts) to
// docs/rebuild/knowledge.json: npm run knowledge. Re-run after changing any of
// it; `npm run knowledge -- --check` fails if the committed copy is stale.
const out = "docs/rebuild/knowledge.json";
const json = JSON.stringify(knowledgeCatalogue(), null, 2) + "\n";
if (process.argv.includes("--check")) {
  const { readFileSync } = require("fs") as typeof import("fs");
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {}
  if (current.replace(/\r\n/g, "\n") !== json) {
    console.error(`✖ ${out} is out of date. Run npm run knowledge and commit it.`);
    process.exit(1);
  }
  console.log(`${out} is up to date.`);
} else {
  mkdirSync("docs/rebuild", { recursive: true });
  writeFileSync(out, json);
  console.log(`Wrote ${out}`);
}

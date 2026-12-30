// Parity check for the review engine: runs computeReview on the invented
// contracts in spec/fixtures and compares the result with spec/expected.
// A rebuild (in any language) passes when it produces the same expected files
// from the same fixtures; see docs/rebuild/README.md.
//
//   npm run spec               compare, exit 1 on any difference
//   npm run spec -- --update   rewrite spec/expected from the current engine
//
// The inputs are fixed so the output is deterministic: no repository (unless
// the fixture brings its own invented one, e.g. a template), no clause
// library, custom clauses, feedback or learned models; the three starter
// business rules; the fixture's own invented contract register, if any; the
// fixture's own invented clause reviews, if any; word matching only (no
// embedding model).

import { promises as fs } from "fs";
import path from "path";
import type { BusinessRule } from "@prisma/client";
import { CONTRACT_TYPE_KEYS, type ContractType } from "../src/lib/contracts/types";
import { detectEntity } from "../src/lib/contracts/entities";
import { STARTER_RULES } from "../src/lib/checks/business";
import { guessContractType } from "../src/lib/learning";
import { computeReview, type ReviewInputs } from "../src/lib/review/engine";
import { riskScore } from "../src/lib/review/types";
import type { RegisterRecord } from "../src/lib/register/match";
import { typeFromRegister } from "../src/lib/register/type";
import { DocText } from "../src/lib/text/locate";
import { segment } from "../src/lib/contracts/segment";
import type { ClauseReviewNote } from "../src/lib/library/review-text";
import type { RepoDocument } from "../src/lib/checks/boilerplate";

type FixtureRepoDoc = { title: string; contractType: string; entity?: string; isTemplate: boolean; pages: string[] };
type Fixture = { title: string; description?: string; pages: string[]; contractType?: string; entity?: string; factsJson?: string; counterparty?: string; register?: RegisterRecord[]; repository?: FixtureRepoDoc[]; clauseReviews?: ClauseReviewNote[] };

// a fixture's invented repository, segmented as ingest would store it
function fixtureRepository(docs: FixtureRepoDoc[] = []): RepoDocument[] {
  return docs.map((d, i) => {
    const doc = new DocText(d.pages);
    return {
      id: `fixture-repo-${i + 1}`,
      title: d.title,
      contractType: d.contractType,
      entity: d.entity ?? "",
      isTemplate: d.isTemplate,
      text: doc.full,
      clauses: segment(doc).map((c) => ({ heading: c.heading, text: c.text, clauseType: c.type })),
    };
  });
}

const ROOT = path.join(process.cwd(), "spec");
const FIXED_DATE = new Date("2026-01-01T00:00:00.000Z");

const starterRules: BusinessRule[] = STARTER_RULES.map((r, i) => ({
  id: `starter-${i + 1}`,
  name: r.name,
  description: r.description,
  kind: r.kind,
  pattern: r.pattern,
  threshold: r.threshold,
  severity: r.severity,
  appliesTo: "",
  entities: "",
  exceptions: "[]",
  guidance: r.guidance,
  enabled: true,
  createdAt: FIXED_DATE,
  updatedAt: FIXED_DATE,
}));

export async function runFixture(f: Fixture) {
  const full = f.pages.join("\n\n");
  const models = { contractType: null, clauseType: null };
  const detected: ReviewInputs["detected"] = guessContractType(full, models);
  const chosen = f.contractType && CONTRACT_TYPE_KEYS.includes(f.contractType as ContractType) ? (f.contractType as ContractType) : null;
  let contractType: ContractType = chosen ?? (detected.type as ContractType);
  const entity = f.entity ?? detectEntity(full);
  // as in run.ts: a fixture without a type is one nobody has typed
  if (!chosen) {
    let counterparty = f.counterparty ?? "";
    try {
      const v = (JSON.parse(f.factsJson ?? "{}") as { counterparty?: unknown }).counterparty;
      if (typeof v === "string" && v) counterparty = v;
    } catch {
      // no reviewer facts
    }
    const fromRegister = typeFromRegister({ fullText: full, flatText: new DocText(f.pages).flat, current: contractType, detected, register: f.register ?? [], counterparty, entity });
    if (fromRegister) [contractType, detected.fromRegister] = [fromRegister.type, fromRegister];
  }
  const result = await computeReview({
    pages: f.pages,
    contractType,
    detected,
    entity,
    factsJson: f.factsJson ?? "{}",
    counterparty: f.counterparty ?? "",
    repository: fixtureRepository(f.repository),
    library: [],
    clauseReviews: f.clauseReviews,
    customClauses: [],
    businessRules: starterRules,
    register: f.register ?? [],
    disabledLegalRules: new Set(),
    calibration: { votes: new Map(), overrides: new Map() },
    models,
    clauseExamples: [],
    useMeaning: false,
    previous: null,
    ai: { status: "off" },
  });
  return { riskScore: riskScore(result.findings), result };
}

const label = (f: { status: string; id: string; title: string }) => `${f.status.padEnd(7)} ${f.id}  ${f.title}`;

async function main() {
  const update = process.argv.includes("--update");
  const names = (await fs.readdir(path.join(ROOT, "fixtures"))).filter((n) => n.endsWith(".json")).sort();
  let failed = 0;
  for (const name of names) {
    const fixture = JSON.parse(await fs.readFile(path.join(ROOT, "fixtures", name), "utf8")) as Fixture;
    const actual = await runFixture(fixture);
    const file = path.join(ROOT, "expected", name);
    const text = JSON.stringify(actual, null, 2) + "\n";
    if (update) {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, text);
      console.log(`wrote  ${name}: ${actual.result.contractType}, entity ${actual.result.entity || "none"}, risk ${actual.riskScore}, ${actual.result.findings.length} findings`);
      continue;
    }
    const expectedText = await fs.readFile(file, "utf8").catch(() => null);
    if (expectedText === null) {
      failed++;
      console.log(`MISSING ${name}: no expected file (run with --update)`);
      continue;
    }
    if (expectedText.replace(/\r\n/g, "\n") === text) {
      console.log(`ok     ${name}`);
      continue;
    }
    failed++;
    const expected = JSON.parse(expectedText) as typeof actual;
    console.log(`DIFF   ${name}`);
    if (expected.riskScore !== actual.riskScore) console.log(`  risk score ${expected.riskScore} -> ${actual.riskScore}`);
    for (const k of ["contractType", "entity", "summary"] as const) if (expected.result[k] !== actual.result[k]) console.log(`  ${k}: ${JSON.stringify(expected.result[k])} -> ${JSON.stringify(actual.result[k])}`);
    const before = new Set(expected.result.findings.map(label));
    const after = new Set(actual.result.findings.map(label));
    for (const l of before) if (!after.has(l)) console.log(`  - ${l}`);
    for (const l of after) if (!before.has(l)) console.log(`  + ${l}`);
    if ([...before].every((l) => after.has(l)) && before.size === after.size) console.log("  findings match by id and title; other fields differ (compare the JSON)");
  }
  if (!update) console.log(failed ? `\n${failed} of ${names.length} fixtures differ.` : `\nAll ${names.length} fixtures match.`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1]?.endsWith("spec.ts")) main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { createHash } from "crypto";
import { promises as fs } from "fs";
import path from "path";
import JSZip from "jszip";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { readFile, saveFileAt } from "../storage";
import { knowledgeCatalogue } from "./knowledge";
import { normaliseEntity } from "../contracts/entities";

// A complete, self-describing copy of the tool: every row of every table,
// every stored contract file, the code-defined knowledge (knowledge.json), the
// database schema and migrations, and the rebuild docs. One zip, so it can be
// archived, handed to another team, or loaded into a rebuilt system. See
// docs/rebuild/export-format.md.
//
// Tables are found from the Prisma schema at run time, so a table added later
// is exported (and imported) without changing this file.

export const EXPORT_FORMAT = "contract-review-export";
export const EXPORT_FORMAT_VERSION = 1;
const PAGE = 500;

type Field = { name: string; kind: string; type: string; isId: boolean; isList: boolean; relationFromFields?: readonly string[] };
type Model = { name: string; fields: readonly Field[]; primaryKey: { fields: readonly string[] } | null };

export const models = (): Model[] => Prisma.dmmf.datamodel.models as unknown as Model[];
const delegate = (name: string) => (prisma as unknown as Record<string, { findMany: (a: object) => Promise<Record<string, unknown>[]>; count: () => Promise<number>; createMany: (a: object) => Promise<unknown>; deleteMany: () => Promise<unknown> }>)[name[0].toLowerCase() + name.slice(1)];
const keyFields = (m: Model) => m.primaryKey?.fields ?? m.fields.filter((f) => f.isId).map((f) => f.name);
const scalarFields = (m: Model) => m.fields.filter((f) => f.kind === "scalar" || f.kind === "enum");

// Parents before children, so foreign keys hold on import.
export function modelsInLoadOrder(): Model[] {
  const all = models();
  const deps = new Map(all.map((m) => [m.name, new Set(m.fields.filter((f) => f.kind === "object" && f.relationFromFields?.length).map((f) => f.type))]));
  const out: Model[] = [];
  const seen = new Set<string>();
  const visit = (m: Model) => {
    if (seen.has(m.name)) return;
    seen.add(m.name);
    for (const d of deps.get(m.name) ?? []) if (d !== m.name) visit(all.find((x) => x.name === d)!);
    out.push(m);
  };
  all.forEach(visit);
  return out;
}

const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

// JSON for one row: dates as ISO strings, bytes as base64.
function encodeRow(m: Model, row: Record<string, unknown>): string {
  const out: Record<string, unknown> = {};
  for (const f of scalarFields(m)) {
    const v = row[f.name];
    out[f.name] = v instanceof Uint8Array ? Buffer.from(v).toString("base64") : v instanceof Date ? v.toISOString() : v;
  }
  return JSON.stringify(out);
}

function decodeRow(m: Model, raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of scalarFields(m)) {
    if (!(f.name in raw)) continue;
    const v = raw[f.name];
    if (v === null || v === undefined) out[f.name] = v ?? null;
    else if (f.type === "DateTime") out[f.name] = new Date(String(v));
    else if (f.type === "Bytes") out[f.name] = Buffer.from(String(v), "base64");
    else out[f.name] = v;
  }
  return out;
}

// Values from older exports that this build stores differently (the same
// changes the migrations made): AIC NCore became the delta entity.
function upgradeRow(model: string, row: Record<string, unknown>): Record<string, unknown> {
  if (model === "Document" && typeof row.entity === "string") row.entity = normaliseEntity(row.entity);
  if ((model === "BusinessRule" || model === "CustomClause") && typeof row.entities === "string")
    row.entities = [...new Set(row.entities.split(";").filter(Boolean).map(normaliseEntity))].join(";");
  if (model === "Review" && typeof row.resultJson === "string") row.resultJson = row.resultJson.replace('"entity":"aic"', '"entity":"delta"');
  return row;
}

// Stored file keys ("blob:contracts/2026-11/x.pdf", "2026-11/x.pdf") become paths in the zip.
const filePath = (storageKey: string) => `files/${storageKey.replace(/^blob:/, "blob/").replace(/\.\.+/g, "_")}`;

export type ExportOptions = { files?: boolean; onProgress?: (message: string) => void };

export async function buildExport(opts: ExportOptions = {}): Promise<JSZip> {
  const zip = new JSZip();
  const say = opts.onProgress ?? (() => {});
  const checksums: Record<string, string> = {};
  const add = (name: string, data: string | Uint8Array) => {
    zip.file(name, data, { binary: typeof data !== "string" });
    checksums[name] = sha256(data);
  };

  const tables: { model: string; file: string; rows: number; primaryKey: readonly string[] }[] = [];
  for (const m of modelsInLoadOrder()) {
    const d = delegate(m.name);
    const orderBy = keyFields(m).map((k) => ({ [k]: "asc" }));
    const lines: string[] = [];
    for (let skip = 0; ; skip += PAGE) {
      const rows = await d.findMany({ orderBy, skip, take: PAGE });
      lines.push(...rows.map((r) => encodeRow(m, r)));
      if (rows.length < PAGE) break;
    }
    const file = `data/${m.name}.ndjson`;
    add(file, lines.length ? lines.join("\n") + "\n" : "");
    tables.push({ model: m.name, file, rows: lines.length, primaryKey: keyFields(m) });
    say(`${m.name}: ${lines.length} rows`);
  }

  const files: { documentId: string; storageKey: string; path: string | null; mimeType: string; size: number; sha256?: string; error?: string }[] = [];
  if (opts.files !== false) {
    const docs = await prisma.document.findMany({ select: { id: true, storageKey: true, mimeType: true, size: true }, orderBy: { id: "asc" } });
    for (const doc of docs) {
      try {
        const data = new Uint8Array(await readFile(doc.storageKey));
        const p = filePath(doc.storageKey);
        add(p, data);
        files.push({ documentId: doc.id, storageKey: doc.storageKey, path: p, mimeType: doc.mimeType, size: data.length, sha256: checksums[p] });
      } catch (err) {
        files.push({ documentId: doc.id, storageKey: doc.storageKey, path: null, mimeType: doc.mimeType, size: doc.size, error: err instanceof Error ? err.message : "unreadable" });
      }
    }
    say(`files: ${files.filter((f) => f.path).length} of ${files.length}`);
  }

  add("knowledge.json", JSON.stringify(knowledgeCatalogue(), null, 2));

  // The schema, migrations, rebuild docs and parity fixtures travel with the data when they are
  // available (they are bundled into the deployed export function, see next.config.mjs).
  const extras = await collect(["prisma/schema.prisma", "prisma/migrations", "docs/rebuild", "spec"]);
  for (const [name, data] of extras) add(name, data);

  const manifest = {
    format: EXPORT_FORMAT,
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    source: {
      app: "contract-review-tool",
      repository: "https://github.com/sno-tech-nudge/Contract-review-tool",
      commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
      environment: process.env.VERCEL_ENV || "local",
    },
    tables,
    files,
    includesFiles: opts.files !== false,
    secrets:
      "User.passwordHash and User.setupHash are one-way hashes (scrypt and sha256). AUTH_SECRET, APP_PASSWORD and API keys are never exported.",
    checksums,
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  return zip;
}

async function collect(paths: string[]): Promise<[string, Uint8Array][]> {
  const out: [string, Uint8Array][] = [];
  const walk = async (rel: string) => {
    const full = path.join(process.cwd(), rel);
    const stat = await fs.stat(full).catch(() => null);
    if (!stat) return;
    if (stat.isDirectory()) for (const e of await fs.readdir(full)) await walk(path.posix.join(rel, e));
    else out.push([rel, new Uint8Array(await fs.readFile(full))]);
  };
  for (const p of paths) await walk(p);
  return out;
}

export type ImportReport = { tables: { model: string; rows: number }[]; files: { restored: number; missing: number }; warnings: string[] };

// Loads an export into an empty database (and file store). Refuses to mix with
// existing data unless `replace` is set, in which case every table is emptied first.
export async function importExport(data: Uint8Array, opts: { replace?: boolean; onProgress?: (message: string) => void } = {}): Promise<ImportReport> {
  const say = opts.onProgress ?? (() => {});
  const zip = await JSZip.loadAsync(data);
  const manifestFile = zip.file("manifest.json");
  if (!manifestFile) throw new Error("Not an export: manifest.json is missing.");
  const manifest = JSON.parse(await manifestFile.async("string"));
  if (manifest.format !== EXPORT_FORMAT) throw new Error(`Not a ${EXPORT_FORMAT} file.`);
  if (manifest.formatVersion > EXPORT_FORMAT_VERSION) throw new Error(`This export is format ${manifest.formatVersion}; this build reads up to ${EXPORT_FORMAT_VERSION}.`);

  const warnings: string[] = [];
  for (const [name, expected] of Object.entries(manifest.checksums as Record<string, string>)) {
    const f = zip.file(name);
    if (!f) throw new Error(`The export is incomplete: ${name} is missing.`);
    if (sha256(await f.async("uint8array")) !== expected) throw new Error(`The export is damaged: ${name} does not match its checksum.`);
  }

  const order = modelsInLoadOrder();
  const counts = await Promise.all(order.map((m) => delegate(m.name).count()));
  if (counts.some((c) => c > 0)) {
    if (!opts.replace) throw new Error("The database already has data. Import into an empty database, or pass replace to wipe it first.");
    for (const m of [...order].reverse()) await delegate(m.name).deleteMany();
  }

  const tables: ImportReport["tables"] = [];
  for (const m of order) {
    const entry = (manifest.tables as { model: string; file: string; rows: number }[]).find((t) => t.model === m.name);
    if (!entry) {
      warnings.push(`${m.name}: not in the export (a newer table), left empty.`);
      continue;
    }
    const text = await zip.file(entry.file)!.async("string");
    const rows = text.split("\n").filter(Boolean).map((l) => upgradeRow(m.name, decodeRow(m, JSON.parse(l))));
    for (let i = 0; i < rows.length; i += PAGE) await delegate(m.name).createMany({ data: rows.slice(i, i + PAGE) });
    if (rows.length !== entry.rows) warnings.push(`${m.name}: manifest says ${entry.rows} rows, file has ${rows.length}.`);
    tables.push({ model: m.name, rows: rows.length });
    say(`${m.name}: ${rows.length} rows`);
  }
  for (const t of manifest.tables as { model: string }[]) if (!order.some((m) => m.name === t.model)) warnings.push(`${t.model}: in the export but not in this schema, skipped.`);

  let restored = 0;
  let missing = 0;
  for (const f of manifest.files as { documentId: string; storageKey: string; path: string | null; mimeType?: string }[]) {
    if (!f.path) {
      missing++;
      warnings.push(`File for ${f.storageKey} was not in the export.`);
      continue;
    }
    const key = await saveFileAt(f.storageKey, Buffer.from(await zip.file(f.path)!.async("uint8array")), f.mimeType);
    // stored somewhere else here (Blob vs disk): point the document at it
    if (key !== f.storageKey) await prisma.document.update({ where: { id: f.documentId }, data: { storageKey: key } });
    restored++;
  }
  say(`files: ${restored} restored, ${missing} missing`);
  return { tables, files: { restored, missing }, warnings };
}

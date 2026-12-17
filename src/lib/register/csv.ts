// Reads a contract register exported as CSV (from Excel or Google Sheets).
// Column names are matched loosely ("With", "Program", "Contract link (if
// signed)", "Donor"); unknown columns are reported, not guessed at. Pure, so
// the Register page can preview an import in the browser.

import { parseEntity, parseNature, parseStatus, type RegisterRecord } from "./match";
import { parseContractDate } from "../contracts/expiry";

export type RegisterRow = Omit<RegisterRecord, "id">;

const COLUMNS: Record<Exclude<keyof RegisterRow, "source" | "asOf">, RegExp> = {
  programme: /^(programme|program|initiative|cohort name)$/,
  counterparty: /^(with|counterparty|counter party|organisation|organization|party|partner|grantee|vendor|name|other party)$/,
  aliases: /^(aliases|alias|also known as|other names?)$/,
  purpose: /^(purpose|description|scope|for)$/,
  contractFile: /^(contract link.*|contract|contract file|file|link|signed contract)$/,
  nature: /^(nature|type|contract type|kind)$/,
  status: /^(status|stage)$/,
  expiresOn: /^(expiry|expiry date|expires|expires on|end date|ends|ends on|valid (till|until|up ?to)|contract end( date)?|date of expiry|tenure end)$/,
  entity: /^(entity|signing entity|our entity|contracting entity)$/,
  donor: /^(donor|funder|funded by|source of funds)$/,
  remarks: /^(remarks?|notes?|comments?)$/,
};

// RFC 4180: quoted fields may hold commas, quotes ("") and line breaks.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

export type ParsedRegister = { rows: RegisterRow[]; skipped: number; columns: Partial<Record<keyof RegisterRow, string>>; ignored: string[] };

export function readRegisterCsv(text: string, meta: { source: string; asOf: string }): ParsedRegister {
  const table = parseCsv(text);
  // the header is the first row naming a counterparty column
  const headerAt = table.findIndex((r) => r.some((c) => COLUMNS.counterparty.test(clean(c).toLowerCase())));
  if (headerAt < 0) return { rows: [], skipped: table.length, columns: {}, ignored: [] };
  const header = table[headerAt].map((c) => clean(c).toLowerCase());
  const index: Partial<Record<keyof RegisterRow, number>> = {};
  const columns: ParsedRegister["columns"] = {};
  const ignored: string[] = [];
  header.forEach((h, i) => {
    const key = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).find((k) => COLUMNS[k].test(h) && index[k] === undefined);
    if (key) {
      index[key] = i;
      columns[key] = table[headerAt][i].trim();
    } else if (h) ignored.push(table[headerAt][i].trim());
  });
  const cell = (r: string[], k: keyof typeof COLUMNS) => (index[k] === undefined ? "" : clean(r[index[k]!] ?? ""));

  const rows: RegisterRow[] = [];
  let skipped = 0;
  for (const r of table.slice(headerAt + 1)) {
    const counterparty = cell(r, "counterparty");
    // repeated header rows (a sheet printed in sections) and blank names
    if (!counterparty || COLUMNS.counterparty.test(counterparty.toLowerCase())) {
      skipped++;
      continue;
    }
    rows.push({
      source: meta.source,
      asOf: meta.asOf,
      programme: cell(r, "programme"),
      counterparty: counterparty.slice(0, 200),
      aliases: cell(r, "aliases"),
      purpose: cell(r, "purpose"),
      contractFile: cell(r, "contractFile"),
      nature: parseNature(cell(r, "nature")),
      status: parseStatus(cell(r, "status")),
      expiresOn: parseContractDate(cell(r, "expiresOn")),
      entity: parseEntity(cell(r, "entity")),
      donor: cell(r, "donor"),
      remarks: cell(r, "remarks"),
    });
  }
  return { rows, skipped, columns, ignored };
}

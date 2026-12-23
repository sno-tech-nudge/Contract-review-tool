import JSZip from "jszip";
import { DOMParser, XMLSerializer, type Document as XmlDocument, type Element as XmlElement, type Node as XmlNode } from "@xmldom/xmldom";

// Word files with margin comments. A comment is anchored to the passage it
// quotes, found the same way the viewer finds quotes (letters and digits only,
// so spacing, punctuation and line breaks do not matter). The comments are
// ordinary Word comments under the reviewer's name, so they can be edited,
// answered or deleted like any other.

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const REL_COMMENTS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments";
const CT_COMMENTS = "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type WordComment = {
  quote?: string; // wording in the contract the comment belongs to; none = the start of the document
  heading: string; // first line, in bold
  lines: string[]; // the rest, one paragraph each
};

export type CommentAuthor = { name: string; initials: string; date: Date };

export type Placement = { placed: number; atStart: number; notFound: number };

// Characters XML 1.0 does not allow.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");

const esc = (s: string) => clean(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function initialsOf(name: string): string {
  const words = name.split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
  return words.slice(0, 2).map((w) => w.replace(/[^A-Za-z]/g, "")[0]?.toUpperCase() ?? "").join("") || "R";
}

// ---------------------------------------------------------------------------
// A plain Word file from text (for contracts uploaded as PDF or text)

// PDF text comes one printed line at a time. Lines are joined back into
// paragraphs; a blank line, a clause number, a bullet or a heading in capitals
// starts a new one.
const STARTS_PARAGRAPH = /^(\(?[0-9]{1,3}(\.[0-9]{1,3})*[.)]?\s|\(?[ivxlc]{1,5}[.)]\s|\(?[a-z][.)]\s|\([a-z0-9]{1,4}\)\s|[-•▪●◦]\s|(article|clause|schedule|annexure|annex|appendix|section|part)\s+[0-9a-z]+\b)/i;
const isHeading = (line: string) => line.length <= 90 && /[A-Z]{3}/.test(line) && line === line.toUpperCase();

export function paragraphsOf(page: string): string[] {
  const out: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur.trim()) out.push(cur.trim());
    cur = "";
  };
  for (const raw of page.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) {
      flush();
      continue;
    }
    if (cur && (STARTS_PARAGRAPH.test(line) || isHeading(line) || isHeading(cur) || (/[.:;]$/.test(cur) && /^[A-Z]/.test(line)))) flush();
    if (cur.endsWith("-") && /^[a-z]/.test(line)) cur = cur.slice(0, -1) + line;
    else cur = cur ? `${cur} ${line}` : line;
  }
  flush();
  return out;
}

export async function docxFromPages(pages: string[], title: string): Promise<Buffer> {
  const body: string[] = [];
  pages.forEach((page, i) => {
    const paras = paragraphsOf(page);
    if (!paras.length) paras.push("");
    paras.forEach((p, j) => {
      const pageBreak = i > 0 && j === 0 ? `<w:r><w:br w:type="page"/></w:r>` : "";
      const bold = isHeading(p) ? "<w:rPr><w:b/></w:rPr>" : "";
      body.push(`<w:p>${pageBreak}<w:r>${bold}<w:t xml:space="preserve">${esc(p)}</w:t></w:r></w:p>`);
    });
  });
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  zip.file(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`,
  );
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    "word/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="264" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
  );
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

// ---------------------------------------------------------------------------
// Adding comments to a Word file

type Atom = { t: XmlElement; text: string; para: XmlElement | null };

// Text that is not part of the visible document: deleted tracked changes,
// field codes, and the fallback copies of text boxes.
const SKIP = new Set(["w:del", "w:delText", "w:instrText", "mc:Fallback", "w:txbxContent", "w:footnoteReference", "w:endnoteReference"]);

const elements = (n: XmlNode): XmlElement[] => {
  const out: XmlElement[] = [];
  for (let c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as XmlElement);
  return out;
};

function collectAtoms(body: XmlElement): Atom[] {
  const atoms: Atom[] = [];
  const walk = (n: XmlElement, para: XmlElement | null) => {
    if (SKIP.has(n.nodeName)) return;
    if (n.nodeName === "w:t") {
      atoms.push({ t: n, text: n.textContent ?? "", para });
      return;
    }
    const p = n.nodeName === "w:p" ? n : para;
    for (const c of elements(n)) walk(c, p);
  };
  walk(body, null);
  return atoms;
}

// The document's letters and digits, each mapped back to where it sits.
function squashed(atoms: Atom[]) {
  let text = "";
  const at: { atom: number; offset: number }[] = [];
  atoms.forEach((a, atom) => {
    for (let offset = 0; offset < a.text.length; offset++) {
      for (const ch of a.text[offset].toLowerCase()) {
        if (/[a-z0-9]/.test(ch)) {
          text += ch;
          at.push({ atom, offset });
        }
      }
    }
  });
  return { text, at };
}

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Where a quote sits in the squashed text: the whole quote, then shorter
// prefixes and a middle slice (as in the viewer), so a quote that was trimmed
// or lightly reworded still lands in the right place.
export function findQuote(haystack: string, quote: string): [number, number] | null {
  const q = squash(quote);
  if (q.length < 6) return null;
  const probes: [number, number][] = [[0, q.length]];
  for (const len of [160, 90, 50, 28]) if (q.length > len) probes.push([0, len]);
  if (q.length > 60) probes.push([Math.floor(q.length / 2) - 20, Math.floor(q.length / 2) + 20]);
  for (const [from, to] of probes) {
    const hit = haystack.indexOf(q.slice(from, to));
    if (hit < 0) continue;
    const start = Math.max(0, hit - from);
    return [start, Math.min(haystack.length, start + q.length)];
  }
  return null;
}

// The place just before character `offset` of a w:t: the parent to insert
// into and the node to insert before. Splits the run when the place is inside
// it, copying its formatting to the second half.
function boundary(doc: XmlDocument, t: XmlElement, offset: number): { parent: XmlNode; before: XmlNode | null } {
  const run = t.parentNode as XmlElement;
  const parent = run.parentNode as XmlNode;
  const text = t.textContent ?? "";
  const content = elements(run).filter((e) => e.nodeName !== "w:rPr");
  const first = content[0] === t;
  const last = content[content.length - 1] === t;
  if (offset <= 0 && first) return { parent, before: run };
  if (offset >= text.length && last) return { parent, before: run.nextSibling };

  const second = run.cloneNode(false) as XmlElement;
  const rPr = elements(run).find((e) => e.nodeName === "w:rPr");
  if (rPr) second.appendChild(rPr.cloneNode(true));
  if (offset <= 0) {
    // t and everything after it move to the second run
    for (let n: XmlNode | null = t; n; ) {
      const next: XmlNode | null = n.nextSibling;
      second.appendChild(n);
      n = next;
    }
  } else {
    for (let n: XmlNode | null = t.nextSibling; n; ) {
      const next: XmlNode | null = n.nextSibling;
      second.appendChild(n);
      n = next;
    }
    if (offset < text.length) {
      const rest = doc.createElementNS(W, "w:t");
      rest.setAttribute("xml:space", "preserve");
      rest.appendChild(doc.createTextNode(text.slice(offset)));
      second.insertBefore(rest, rPr ? second.firstChild!.nextSibling : second.firstChild);
      while (t.firstChild) t.removeChild(t.firstChild);
      t.appendChild(doc.createTextNode(text.slice(0, offset)));
      t.setAttribute("xml:space", "preserve");
    }
  }
  parent.insertBefore(second, run.nextSibling);
  return { parent, before: second };
}

function commentXml(doc: XmlDocument, id: number, c: WordComment, author: CommentAuthor): XmlElement {
  const el = doc.createElementNS(W, "w:comment");
  el.setAttribute("w:id", String(id));
  el.setAttribute("w:author", clean(author.name));
  el.setAttribute("w:initials", clean(author.initials));
  el.setAttribute("w:date", author.date.toISOString().replace(/\.\d{3}Z$/, "Z"));
  const para = (text: string, bold: boolean, ref: boolean) => {
    const p = doc.createElementNS(W, "w:p");
    if (ref) {
      const r = doc.createElementNS(W, "w:r");
      r.appendChild(doc.createElementNS(W, "w:annotationRef"));
      p.appendChild(r);
    }
    const r = doc.createElementNS(W, "w:r");
    if (bold) {
      const rPr = doc.createElementNS(W, "w:rPr");
      rPr.appendChild(doc.createElementNS(W, "w:b"));
      r.appendChild(rPr);
    }
    const t = doc.createElementNS(W, "w:t");
    t.setAttribute("xml:space", "preserve");
    t.appendChild(doc.createTextNode(clean(text)));
    r.appendChild(t);
    p.appendChild(r);
    el.appendChild(p);
  };
  para(c.heading, true, true);
  for (const line of c.lines) if (line.trim()) para(line, false, false);
  return el;
}

const parse = (xml: string): XmlDocument => new DOMParser().parseFromString(xml, "text/xml");
const serialise = (doc: XmlDocument) => new XMLSerializer().serializeToString(doc);

// Adds the comments to a Word file and returns the new file. Comments whose
// wording cannot be found go on the document's first paragraph, with the
// wording they refer to, so nothing is dropped.
export async function addComments(docx: Buffer, comments: WordComment[], author: CommentAuthor): Promise<{ buffer: Buffer; placement: Placement }> {
  const zip = await JSZip.loadAsync(docx);
  const docFile = zip.file("word/document.xml");
  if (!docFile) throw new Error("This Word file has no document body.");
  const doc = parse(await docFile.async("string"));
  const body = doc.getElementsByTagName("w:body")[0] as XmlElement | undefined;
  if (!body) throw new Error("This Word file has no document body.");

  const atoms = collectAtoms(body);
  const { text, at } = squashed(atoms);
  if (!at.length) throw new Error("This Word file has no text to comment on.");

  // the first paragraph with letters or digits carries comments with no place of their own
  const firstPara = atoms[at[0].atom].para;
  let lastInFirst = 0;
  while (lastInFirst + 1 < at.length && atoms[at[lastInFirst + 1].atom].para === firstPara) lastInFirst++;
  const startRange: [number, number] = [0, lastInFirst + 1];

  // existing comments keep their ids; ours follow on
  const commentsPath = "word/comments.xml";
  const existing = zip.file(commentsPath);
  const cdoc = existing ? parse(await existing.async("string")) : parse(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${W}"/>`);
  const croot = cdoc.documentElement as XmlElement;
  let nextId = 0;
  for (const c of Array.from(cdoc.getElementsByTagName("w:comment")) as XmlElement[]) nextId = Math.max(nextId, Number(c.getAttribute("w:id")) + 1 || 0);

  const placement: Placement = { placed: 0, atStart: 0, notFound: 0 };
  type Mark = { atom: number; offset: number; ends: number[]; starts: number[] };
  const marks = new Map<string, Mark>();
  const mark = (pos: { atom: number; offset: number }, kind: "ends" | "starts", id: number) => {
    const key = `${pos.atom}:${pos.offset}`;
    const m = marks.get(key) ?? { atom: pos.atom, offset: pos.offset, ends: [], starts: [] };
    m[kind].push(id);
    marks.set(key, m);
  };

  for (const c of comments) {
    let range = c.quote ? findQuote(text, c.quote) : null;
    let entry = c;
    if (!range) {
      range = startRange;
      if (c.quote) {
        placement.notFound++;
        const q = c.quote.replace(/\s+/g, " ").trim();
        entry = { ...c, lines: [`Could not place this comment on its wording in this copy: "${q.length > 160 ? q.slice(0, 157) + "..." : q}"`, ...c.lines] };
      } else placement.atStart++;
    } else placement.placed++;
    const id = nextId++;
    croot.appendChild(commentXml(cdoc, id, entry, author));
    const startPos = at[range[0]];
    const endChar = at[range[1] - 1];
    mark(startPos, "starts", id);
    mark({ atom: endChar.atom, offset: endChar.offset + 1 }, "ends", id);
  }

  // Insert from the end of the document backwards, so the places still to
  // be marked are not moved by the runs split so far.
  const ordered = [...marks.values()].sort((a, b) => b.atom - a.atom || b.offset - a.offset);
  for (const m of ordered) {
    const { parent, before } = boundary(doc, atoms[m.atom].t, m.offset);
    const nodes: XmlElement[] = [];
    for (const id of m.ends) {
      const end = doc.createElementNS(W, "w:commentRangeEnd");
      end.setAttribute("w:id", String(id));
      const ref = doc.createElementNS(W, "w:r");
      const cr = doc.createElementNS(W, "w:commentReference");
      cr.setAttribute("w:id", String(id));
      ref.appendChild(cr);
      nodes.push(end, ref);
    }
    for (const id of m.starts) {
      const start = doc.createElementNS(W, "w:commentRangeStart");
      start.setAttribute("w:id", String(id));
      nodes.push(start);
    }
    for (const n of nodes) parent.insertBefore(n, before);
  }

  zip.file("word/document.xml", serialise(doc));
  zip.file(commentsPath, serialise(cdoc));

  if (!existing) {
    const relsPath = "word/_rels/document.xml.rels";
    const relsFile = zip.file(relsPath);
    const rels = parse(relsFile ? await relsFile.async("string") : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`);
    const rroot = rels.documentElement as XmlElement;
    const list = Array.from(rels.getElementsByTagName("Relationship")) as XmlElement[];
    if (!list.some((r) => r.getAttribute("Type") === REL_COMMENTS)) {
      const ids = new Set(list.map((r) => r.getAttribute("Id")));
      let n = 1;
      while (ids.has(`rIdComments${n}`)) n++;
      const rel = rels.createElementNS("http://schemas.openxmlformats.org/package/2006/relationships", "Relationship");
      rel.setAttribute("Id", `rIdComments${n}`);
      rel.setAttribute("Type", REL_COMMENTS);
      rel.setAttribute("Target", "comments.xml");
      rroot.appendChild(rel);
      zip.file(relsPath, serialise(rels));
    }
    const typesFile = zip.file("[Content_Types].xml");
    if (typesFile) {
      const types = parse(await typesFile.async("string"));
      const troot = types.documentElement as XmlElement;
      const overrides = Array.from(types.getElementsByTagName("Override")) as XmlElement[];
      if (!overrides.some((o) => o.getAttribute("PartName") === "/word/comments.xml")) {
        const o = types.createElementNS("http://schemas.openxmlformats.org/package/2006/content-types", "Override");
        o.setAttribute("PartName", "/word/comments.xml");
        o.setAttribute("ContentType", CT_COMMENTS);
        troot.appendChild(o);
        zip.file("[Content_Types].xml", serialise(types));
      }
    }
  }

  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", mimeType: DOCX_TYPE });
  return { buffer, placement };
}

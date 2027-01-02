// Projection of a selected merge. Adopted coordinates and stored edits stay literal.
import { pluralWord, unitWords } from "./edit/sections";
import { numberWord, SPELLED, wordNumber } from "./numberWords";
import { HEADING, touchedHeadings } from "./outline";
import { bodyStart } from "./redline";
import type { Edit, MergeResult, Segment } from "./merge/merge";
import type { DocDef } from "./snapshot";

export type Provision = {
  adoptedLine: number | null;
  resultLine: number | null;
  adoptedLabel: string | null;
  resultLabel: string | null;
  owners: string[];
};

/** `capitals`: a number written as a word is all in them ("ONE"). */
type Format = { prefix: string; suffix: string; style: "arabic" | "roman" | "decimal" | "word"; capitals?: boolean };
type Numbered = Format & { path: number[]; label: string };
type Heading = {
  line: number;
  parent: Heading | null;
  depth: number;
  title: string;
  number?: Numbered;
  unsupportedNumber: boolean;
  old?: Heading;
  owners: string[];
  result?: { label: string; path: number[] };
};

export type Projection = {
  provisions: Provision[];
  cleanLines: string[] | null;
  replacements: Map<number, { line: string; owners: string[] }>;
  diagnostics: { line: number; owners: string[]; message: string }[];
};

const romans: [number, string][] = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];
function roman(n: number): string {
  if (n < 1 || n > 3999) return "";
  return romans
    .map(([value, token]) => {
      const count = Math.floor(n / value);
      n %= value;
      return token.repeat(count);
    })
    .join("");
}

const WORD = new RegExp(`^${SPELLED}$`);
function parsePath(token: string): Pick<Numbered, "path" | "style" | "capitals"> | undefined {
  if (/^[1-9]\d{0,8}(?:\.[1-9]\d{0,8})*$/.test(token)) {
    const path = token.split(".").map(Number);
    return { path, style: path.length === 1 ? "arabic" : "decimal" };
  }
  if (WORD.test(token)) return { path: [wordNumber(token)], style: "word", capitals: token === token.toUpperCase() };
  if (!/^[IVXLCDM]+$/.test(token)) return;
  let n = 0;
  let rest = token;
  for (const [value, part] of romans) {
    while (rest.startsWith(part)) {
      n += value;
      rest = rest.slice(part.length);
    }
  }
  if (!rest && roman(n) === token) return { path: [n], style: "roman" };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function headingNumber(text: string, names: string[]): Numbered | undefined {
  const prefixes = [...new Set(names)].map(escape).join("|");
  const match = new RegExp(`^((?:(?:${prefixes}) +)?)([0-9]+(?:\\.[0-9]+)*|[IVXLCDM]+|${SPELLED})([.:]?)(?=$|[ \\t])`, "i").exec(text);
  if (!match || (!match[1] && !match[3] && !/^\d/.test(match[2]!))) return;
  const parsed = parsePath(match[2]!);
  // "One Member, One Vote" is a name.
  if (parsed && (match[1] || parsed.style !== "word")) return { ...parsed, prefix: match[1]!, suffix: match[3]!, label: match[0] };
}

const headingNames = (depth: number, structure: DocDef["structure"]): string[] => {
  const config = structure && typeof structure === "object" ? structure : undefined;
  const extra = depth === 2 ? config?.level1 : config?.level2;
  return [
    ...(depth === 2 ? ["Article", "Rule", "Plank", "Part", "Sec.", "Sec"] : ["Sec.", "Sec", "Section", "Plank"]),
    ...(typeof extra === "string" && extra ? [extra] : []),
  ];
};
const titleAfter = (text: string, number: Numbered | undefined): string =>
  text.slice(number?.label.length ?? 0).replace(/^\s*[-–—:]?\s*/, "");

/** What of a heading line a rename leaves alone: its marks and its number, which the app keeps in order (SPEC §9 Rename this heading). */
export function headingPrefix(line: string, structure: DocDef["structure"], text = ""): string {
  const m = HEADING.exec(line);
  if (!m) return "";
  const names = headingNames(m[1]!.length, structure);
  const number = headingNumber(m[2]!, names);
  const title = titleAfter(m[2]!, number);
  if (title) return line.slice(0, line.lastIndexOf(title));
  if (!number) return line.trimEnd() + " ";
  // A number with no name yet takes what stands before the name in the document's other headings of this level.
  let between = ". ";
  for (const other of text.split("\n")) {
    const o = HEADING.exec(other);
    if (!o || o[1] !== m[1]) continue;
    const n = headingNumber(o[2]!, names);
    const t = n ? titleAfter(o[2]!, n) : "";
    if (!t) continue;
    between = o[2]!.slice(n!.label.length - n!.suffix.length, o[2]!.lastIndexOf(t));
    break;
  }
  return line.trimEnd().slice(0, line.trimEnd().length - number.suffix.length) + between;
}

function headings(lines: string[], structure: DocDef["structure"]): Heading[] {
  const out: Heading[] = [];
  let parent: Heading | null = null;
  for (let line = bodyStart(lines); line < lines.length; line++) {
    const m = HEADING.exec(lines[line]!);
    if (!m) continue;
    const depth = m[1]!.length;
    const text = m[2]!;
    const names = headingNames(depth, structure);
    const number = headingNumber(text, names);
    const prefix = names.map(escape).join("|");
    const unsupportedNumber =
      !number &&
      new RegExp(
        `^(?:(?:(?:${prefix}) +)?[0-9]|(?:${prefix}) +(?:[IVXLCDM]+|[A-Z]|${SPELLED}|[A-Z-]+[ -](?:hundred|thousand))(?=[ .:\t–—-]|$))`,
        "i",
      ).test(text);
    const h: Heading = {
      line,
      depth,
      parent: depth === 2 ? null : parent,
      number,
      unsupportedNumber,
      title: titleAfter(text, number),
      owners: [],
    };
    out.push(h);
    if (depth === 2) parent = h;
  }
  return out;
}

export type AdoptedHeading = { line: number; label: string };
/** The numbered headings of a text: what a citation can name. */
export const adoptedHeadings = (lines: string[], structure: DocDef["structure"]): AdoptedHeading[] =>
  headings(lines, structure).flatMap((h) => (h.number ? [{ line: h.line, label: h.number.label }] : []));

const sameFormat = (a: Format, b: Format) =>
  a.style === b.style && a.prefix.toLowerCase() === b.prefix.toLowerCase() && a.suffix === b.suffix;

function convention(scope: Heading[], peers: Heading[], structure: DocDef["structure"], depth: number): Format | undefined {
  const evidence = (scope.length ? scope : peers).flatMap((h) => (h.number ? [h.number] : []));
  if (evidence.length) return evidence.every((n) => sameFormat(n, evidence[0]!)) ? evidence[0] : undefined;
  if (!structure || typeof structure !== "object") return;
  const { level1, level2_marker: marker, numbering } = structure;
  if (depth === 2 && typeof level1 === "string")
    return { prefix: level1 + " ", suffix: "", style: numbering === "roman" ? "roman" : "arabic" };
  if (depth === 3 && typeof marker === "string" && marker.split("N").length === 2) {
    const [prefix, suffix] = marker.split("N");
    return { prefix: prefix!, suffix: suffix!, style: numbering === "decimal" ? "decimal" : "arabic" };
  }
}

// Leading (Preamble) and trailing (Provisos) unnumbered headings are outside the sequence: neither counted nor renumbered.
const bare = (h: Heading) => !!h.old && !h.owners.length && !h.old.number && !h.number && !h.unsupportedNumber;
const trim = (list: Heading[], isBare: (h: Heading) => boolean) => {
  let from = 0;
  let to = list.length;
  while (from < to && isBare(list[from]!)) from++;
  while (to > from && isBare(list[to - 1]!)) to--;
  return list.slice(from, to);
};
const last = (h: Heading) => h.number?.path.at(-1);
const unique = (values: string[]) => [...new Set(values)];

export function projectNumbering(base: string[], structure: DocDef["structure"], merged: MergeResult): Projection {
  const diagnostics: Projection["diagnostics"] = [];
  const replacements: Projection["replacements"] = new Map();
  const fail = (line: number, owners: string[], message: string) => diagnostics.push({ line, owners, message });
  const raw: string[] = [];
  const extents: { segment: Exclude<Segment, { kind: "conflict" }>; start: number; end: number }[] = [];
  for (const segment of merged.segments) {
    if (segment.kind === "conflict") return { provisions: [], cleanLines: null, replacements, diagnostics };
    const start = raw.length;
    raw.push(...(segment.kind === "base" ? base.slice(...segment.base) : segment.lines));
    extents.push({ segment, start, end: raw.length });
  }

  const adopted = headings(base, structure);
  const next = headings(raw, structure);
  const consumed = new Map<Heading, string[]>();
  const surviving = new Map<Heading, Heading>();
  let a = 0;
  let b = 0;
  for (const { segment, start, end } of extents) {
    const first = a;
    const firstNext = b;
    while (adopted[a] && adopted[a]!.line < segment.base[1]) a++;
    while (next[b] && next[b]!.line < end) b++;
    const old = adopted.slice(first, a);
    const newHeads = next.slice(firstNext, b);
    if (segment.kind === "base") {
      const byLine = new Map(old.map((h) => [start + h.line - segment.base[0], h]));
      for (const h of newHeads) h.old = byLine.get(h.line);
    } else {
      for (const h of old) consumed.set(h, segment.from);
      for (const h of newHeads) {
        h.owners = segment.from;
        const matches = old.filter((x) => x.depth === h.depth && x.title === h.title && x.title !== "");
        if (matches.length === 1 && newHeads.filter((x) => x.depth === h.depth && x.title === h.title).length === 1) h.old = matches[0];
      }
      const unmatched = old.filter((x) => !newHeads.some((h) => h.old === x));
      const inserts = newHeads.filter((h) => !h.old);
      if (
        unmatched.length === 1 &&
        inserts.length === 1 &&
        unmatched[0]!.depth === inserts[0]!.depth &&
        unmatched[0]!.number?.label === inserts[0]!.number?.label
      ) {
        inserts[0]!.old = unmatched[0];
      } else if (unmatched.some((x) => inserts.some((h) => h.depth === x.depth))) {
        fail(start, segment.from, "Review which adopted headings this change replaces.");
      }
    }
    for (const h of newHeads) if (h.old) surviving.set(h.old, h);
  }

  const scopeKey = (parent: Heading | null, depth: number) => `${depth}:${parent?.line ?? "root"}`;
  const scopes = (list: Heading[]) => {
    const groups = new Map<string, Heading[]>();
    for (const h of list) {
      const key = scopeKey(h.parent, h.depth);
      const group = groups.get(key) ?? [];
      group.push(h);
      groups.set(key, group);
    }
    return groups;
  };
  const oldScopes = scopes(adopted);
  const resultScopes = [...scopes(next).values()].sort((x, y) => x[0]!.depth - y[0]!.depth);
  for (const scope of resultScopes) {
    const { parent, depth } = scope[0]!;
    const oldParent = parent ? parent.old : null;
    const before = trim(
      oldParent === undefined ? [] : (oldScopes.get(scopeKey(oldParent, depth)) ?? []),
      (h) => !h.number && !h.unsupportedNumber,
    );
    const after = trim(scope, bare);
    if (!after.length) continue;
    const changed = before.length !== after.length || after.some((h, i) => h.old !== before[i]);
    const authored = after.some((h) => h.old && h.number?.label !== h.old.number?.label);
    const parentShift = parent?.old?.number && parent.result && String(parent.old.number.path) !== String(parent.result.path);
    if (!changed && !authored && !parentShift) continue;
    if (after.some(bare)) {
      fail(after[0]!.line, unique(after.flatMap((h) => h.owners)), "Review the numbering convention for these headings.");
      continue;
    }
    if (after.some((h) => h.old && h.old.parent !== (h.parent?.old ?? null))) {
      fail(
        after[0]!.line,
        unique([...after.flatMap((h) => h.owners), ...(parent?.owners ?? [])]),
        `Review which ${unitWords(structure).top} contains these ${pluralWord(unitWords(structure).sub)}.`,
      );
      continue;
    }
    const removed = before.filter((h) => !after.some((x) => x.old === h));
    const owners = unique([
      ...removed.flatMap((h) => consumed.get(h) ?? []),
      ...after.flatMap((h) => h.owners),
      ...(parentShift || !parent?.old ? (parent?.owners ?? []) : []),
    ]);
    const peers = adopted.filter((h) => h.depth === depth);
    const format =
      convention(before.length ? before : after, peers, structure, depth) ??
      (!before.length ? convention([], peers, structure, depth) : undefined);
    const expectedPrefix = parent?.old?.number?.path ?? before[0]?.number?.path.slice(0, -1);
    const invalid = before.some(
      (h, i) =>
        last(h) !== (last(before[0]!) ?? 0) + i ||
        (format?.style === "decimal" && h.number?.path.slice(0, -1).join(".") !== expectedPrefix?.join(".")),
    );
    if (!format || invalid) {
      fail(after[0]!.line, owners, "Review the numbering convention for these headings.");
      continue;
    }
    if (!changed && !authored && format.style !== "decimal") continue;
    const first = last(before[0] ?? after[0]!) ?? 1;
    for (const [i, h] of after.entries()) {
      const n = first + i;
      const parentPath = parent?.result?.path ?? parent?.number?.path;
      const prefix = parentPath ?? (before[0]?.number ?? after[0]?.number)?.path.slice(0, -1);
      const path = format.style === "decimal" && prefix ? [...prefix, n] : [n];
      const spelled = (h.number ?? format).capitals ? numberWord(n).toUpperCase() : numberWord(n);
      const token = format.style === "roman" ? roman(n) : format.style === "word" ? spelled : path.join(".");
      if (!token || (format.style === "decimal" && path.length < 2)) {
        fail(h.line, owners, "Review the numbering convention for this heading.");
        continue;
      }
      const explicitlyChanged = h.number && (!h.old || h.number.label !== h.old.number?.label);
      if (h.unsupportedNumber || (explicitlyChanged && (!sameFormat(h.number!, format) || String(h.number!.path) !== String(path)))) {
        fail(
          h.line,
          h.owners,
          `The number in “${raw[h.line]!.replace(HEADING, "$2")}” was typed by hand and may not match once other changes are in. Check the number, or leave it out of the heading so it is numbered automatically.`,
        );
        continue;
      }
      const label = (h.number?.prefix ?? format.prefix) + token + (h.number?.suffix ?? format.suffix);
      h.result = { label, path };
      if (label === h.number?.label) {
        if (h.old?.number?.label !== label && h.old) h.owners = unique([...h.owners, ...owners]);
        continue;
      }
      const mark = raw[h.line]!.slice(0, h.depth + 1);
      const tail = h.number ? raw[h.line]!.slice(mark.length + h.number.label.length) : " " + raw[h.line]!.slice(mark.length);
      replacements.set(h.line, { line: mark + label + tail, owners: h.old ? unique([...h.owners, ...owners]) : h.owners });
      h.owners = replacements.get(h.line)!.owners;
    }
  }

  const provision = (old: Heading | undefined, h: Heading | undefined): Provision => ({
    adoptedLine: old?.line ?? null,
    resultLine: h?.line ?? null,
    adoptedLabel: old?.number?.label ?? null,
    resultLabel: h?.result?.label ?? h?.number?.label ?? null,
    owners: h?.owners ?? (old ? (consumed.get(old) ?? []) : []),
  });
  const provisions = [
    ...adopted.map((h) => provision(h, surviving.get(h))),
    ...next.filter((h) => !h.old).map((h) => provision(undefined, h)),
  ];
  return {
    provisions,
    replacements,
    diagnostics,
    cleanLines: diagnostics.length ? null : raw.map((line, i) => replacements.get(i)?.line ?? line),
  };
}

export function labelNumber(label: string): string {
  return label.trim().split(/\s+/).at(-1)?.replace(/[.:]$/, "") ?? "";
}

export function locationLabel(label: string): string {
  const number = labelNumber(label);
  return /^(?:Sec\.? |Section |\d)/i.test(label) && !wordNumber(number) ? `§${number}` : label;
}

export function provisionAt(projection: Projection, at: number): Provision | undefined {
  return projection.provisions.findLast((p) => p.adoptedLine !== null && p.adoptedLine <= at);
}

/** Presentation edits retain the raw merge's base coordinates and blank ownership. */
export function numberedSegments(segments: Segment[], projection: Projection, keep: (s: Segment) => boolean = () => true): Segment[] {
  if (!projection.cleanLines || projection.replacements.size === 0) return segments;
  const out: Segment[] = [];
  let resultLine = 0;
  for (const s of segments) {
    if (s.kind === "conflict") return segments;
    if (s.kind === "edit") {
      const lines = s.lines.map((line) => projection.replacements.get(resultLine++)?.line ?? line);
      if (keep(s)) out.push({ ...s, lines });
      else if (s.base[0] !== s.base[1]) out.push({ kind: "base", base: s.base });
      continue;
    }
    let start = s.base[0];
    for (let i = start; i < s.base[1]; i++) {
      const replacement = projection.replacements.get(resultLine++);
      if (!replacement) continue;
      if (start < i) out.push({ kind: "base", base: [start, i] });
      out.push({ kind: "edit", base: [i, i + 1], lines: [replacement.line], from: replacement.owners });
      start = i + 1;
    }
    if (start < s.base[1]) out.push({ kind: "base", base: [start, s.base[1]] });
  }
  return out;
}

export function proposalLocations(
  base: string[],
  projection: Projection,
  edits: Array<[string, Edit[]]>,
  range?: readonly [number, number],
) {
  const touched = touchedHeadings(base, edits);
  const relevant = range ? provisionAt(projection, range[0]) : undefined;
  return projection.provisions.flatMap((p) => {
    if (
      p.adoptedLine === null ||
      !p.adoptedLabel ||
      p.resultLabel === null ||
      (range && p !== relevant && (p.adoptedLine < range[0] || p.adoptedLine >= range[1]))
    )
      return [];
    return (touched.get(p.adoptedLine) ?? []).map((id) => ({
      id,
      line: p.adoptedLine!,
      adopted: locationLabel(p.adoptedLabel!),
      projected: locationLabel(p.resultLabel!),
    }));
  });
}

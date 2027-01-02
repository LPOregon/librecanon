import { projectNumbering, type Projection } from "./structuralNumbering";
import { structuralCitations, type CitationWarning } from "./structuralCitations";
import {
  combinedStatus,
  mergeEdits,
  rebase,
  splitlines,
  type ConflictReason,
  type Edit,
  type MergeResult,
  type Segment,
  type SoftConflict,
} from "./merge/merge";
import { placedInPackage, placementOf, voteOpen } from "./decision";
import { COUNTED, SPELLED, wordNumber } from "./numberWords";
import type { DocStructure, Placement, SnapProposal, SetSnapshot, StatusDef, StatusEntry } from "./snapshot";

/** `swappable`: selection order actually breaks this tie (plain text before a heading block is fixed, SPEC §6). */
type OrderSwap = { doc: string; a: string; b: string; swappable: boolean };

/** Plain wording for a soft conflict; `a` comes first. */
export const softText = (title: string, a: string, b: string): string =>
  `Changes #${a} and #${b} both add text after the same line of ${title}; #${a} comes first.`;

export function composedText(ids: string[], named?: Record<string, string>): string {
  const labels = ids.map((id) => named?.[id] ?? `#${id}`);
  return `Combined from ${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}. Check the sentence reads as intended.`;
}

/** The conflict heading names the proposals when it can: "#2 and #5 change the same words". */
export const conflictText = (reason: ConflictReason, labels: string[] = []): string => {
  const who = new Intl.ListFormat("en").format(labels) || "These proposals";
  return {
    ambiguous: `${who} change wording that occurs more than once`,
    overlap: `${who} change the same words`,
    adjacent: `${who} change touching words, with no unchanged word between them`,
    lines: labels.length
      ? `${who}: one adds, removes or splits a sentence that another changes`
      : "One proposal adds, removes or splits a sentence that another changes",
    "same-sentence": `${who} change the same sentence`,
  }[reason];
};

export type CombineResult = {
  perDoc: Record<string, MergeResult>;
  numbering: Record<string, Projection>;
  citations: CitationWarning[];
  status: "clean" | "clean-ordered" | "conflict";
  warnings: string[];
  orderSwaps: OrderSwap[];
};

/** `unit` is the document's own word for a `### ` heading (`structure.level2`), set only when it has one: the cite's label when a heading names none. */
/** `added`: the section's heading is one the edit itself writes. */
export type Touched = { article: string; section: string; unit?: string; added?: boolean };

/** The document's own word for a `### ` heading ("Plank"), or undefined when its structure does not say. */
export const subUnitOf = (structure: DocStructure | string | undefined): string | undefined =>
  typeof structure === "object" ? structure.level2 : undefined;

const NUMBERED = new RegExp(`^##\\s+(\\S+\\s+(?:\\d+|[IVXLC]+)\\b|${COUNTED}\\s+${SPELLED}(?!-))`);
const WORD = new RegExp(`^${SPELLED}(?!-)`);
/** "VII" for "## Article VII – …", "Rule 8" for "## Rule 8 – …", else the heading text up to its first dash. */
export const articleToken = (heading: string): string => {
  if (heading.startsWith("## Article ")) {
    const rest = heading.slice("## Article ".length);
    return WORD.exec(rest)?.[0] ?? rest.split(/[\s–—-]+/)[0] ?? rest;
  }
  const numbered = NUMBERED.exec(heading);
  if (numbered) return numbered[1]!;
  const rest = heading.slice(3);
  return rest.split(DASH)[0]!.trim() || rest;
};

const SECTION_NUM = /^(?:\d+|[IVXLC]+|[A-Z])(?:\.[\dA-Za-z]+)*(?:\([\dA-Za-z]+\))*(?=[.:)]?(?:\s|$))/;
// One space on each side: with more, a line of many spaces takes seconds.
const DASH = /\s[–—-]\s/;
const isNumberedArticle = (a: string) => /^(?:[IVXLC]+|\d+)$/.test(a) || wordNumber(a) > 0;
// The heading's own label word ("Section", "Sec.", "Plank") only when a number follows ("Secretary" is a word, not a label).
// The word comes from the heading, so a Plank document is cited as a plank and never as a section.
const LABEL = new RegExp(`^(?:([A-Za-z]+)\\.?\\s+(?=\\d|[IVXLC]+\\b)|(${COUNTED})\\s+(?=${SPELLED}(?!-)))`);
const unitWord = (w: string) => (/^sec(?:tion)?\.?$/i.test(w) ? "Section" : w);
const labelOf = (section: string, fallback = "Section"): { unit: string; bare: string; num?: string } => {
  const m = LABEL.exec(section);
  if (!m) return { unit: unitWord(fallback), bare: section, num: SECTION_NUM.exec(section)?.[0] };
  const bare = section.slice(m[0].length);
  return { unit: unitWord(m[1] ?? m[2]!), bare, num: (m[2] ? WORD : SECTION_NUM).exec(bare)?.[0] };
};

/** "Art. VII §4", "Rule 8 §1", "Art. III, new section “Dues”"; the article alone when no section was touched. */
export const shortCite = (t: Touched): string => {
  const art = isNumberedArticle(t.article) ? `Art. ${t.article}` : t.article;
  const { unit, bare, num } = labelOf(t.section, t.unit);
  // "5. Meetings" -> "5", "4.1 Quorum" -> "4.1", "12(a) Votes" -> "12(a)", "1: Name" -> "1"; a heading with no number is quoted up to a dash.
  if (num) return `${art} ${unit === "Section" && !wordNumber(num) ? "§" : `${unit} `}${num}`;
  const title = bare.split(DASH)[0]!.trim();
  return title ? `${art}, ${t.added ? `new ${unit.toLowerCase()} ` : ""}“${title}”` : art;
};

/** The pieces of a formal citation: the article, and the section's label word and number when it has one. */
export const citeParts = (t: Touched): { art: string; unit: string; num?: string; quoted?: string } => {
  const art = isNumberedArticle(t.article) ? `Article ${t.article}` : t.article;
  if (!t.section) return { art, unit: "" };
  const { unit, bare, num } = labelOf(t.section, t.unit);
  return num ? { art, unit, num } : { art, unit, quoted: bare.split(DASH)[0]!.trim() };
};

/** "Article VII, Section 5", "Rule 8, Section 1", "Article II, Plank 3"; a heading with no number is quoted; the article alone when no section was touched (RONR 57:14). */
export const formalCite = (t: Touched): string => {
  const { art, unit, num, quoted } = citeParts(t);
  return num ? `${art}, ${unit} ${num}` : quoted !== undefined ? `${art}, “${quoted}”` : art;
};

/** Rank of an amendment-rule label within the set's documents (config order, strictest first); unknown labels sort last. */
export const ruleRank = (set: SetSnapshot, label: string): number => {
  const i = set.config.documents.flatMap((d) => (d.amendment_rules ?? []).map((r) => r.label)).indexOf(label);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
};

/** Context and headings consumed by each edit, in encounter order. */
export function articlesTouched(baseLines: string[], edits: Edit[], unit?: string): Touched[] {
  const out: Touched[] = [];
  const seen = new Set<string>();
  for (const [i1, i2, replacement] of edits) {
    let start = Math.max(0, Math.min(i1, baseLines.length));
    const end = Math.max(start, Math.min(i2, baseLines.length));
    // A strike often starts at the blank line above the section it removes; that line belongs to the section above, which is not touched.
    while (start < end && !baseLines[start]!.trim()) start++;
    let aIdx = -1;
    for (let n = start - 1; n >= 0; n--) {
      if (baseLines[n]!.startsWith("## ")) {
        aIdx = n;
        break;
      }
    }
    let section = "";
    for (let n = start - 1; n > aIdx; n--) {
      if (baseLines[n]!.startsWith("### ")) {
        section = baseLines[n]!.slice(4);
        break;
      }
    }
    let article = aIdx >= 0 ? articleToken(baseLines[aIdx]!) : "";
    const emit = (added = false) => {
      const key = `${article}|${section}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ article, section, ...(unit && section && { unit }), ...(added && { added }) });
      }
    };
    // An insertion beginning with a heading creates its own provision at the anchor.
    const inserted = i1 === i2 && /^#{2,3} /.test(replacement.find((line) => line.trim()) ?? "");
    if (!inserted && !(start < end && /^#{2,3} /.test(baseLines[start]!))) emit();
    for (const line of inserted ? replacement : baseLines.slice(start, end)) {
      if (line.startsWith("## ")) {
        article = articleToken(line);
        section = "";
        emit();
      } else if (line.startsWith("### ")) {
        section = line.slice(4);
        emit(inserted);
      }
    }
  }
  return out;
}

/** Where a line of the adopted text is, for a list of places: "Art. IV §3 of The Birthday Party Bylaws", without the title unless `named`;
 *  the title alone before the first article. */
export function placeOf(set: SetSnapshot, docId: string, line: number, named = true): string {
  const def = set.config.documents.find((d) => d.id === docId);
  const lines = splitlines(set.documents.find((d) => d.id === docId)?.base.text ?? "");
  const [at] = articlesTouched(lines, [[line, line + 1, []]], subUnitOf(def?.structure));
  const [place, title] = [at && shortCite(at), def?.title ?? docId];
  return !place ? title : named ? `${place} of ${title}` : place;
}

/** First amendment_rules entry (config order = strictest first) matching any touched article; else default_rule. */
export function procedureFor(
  set: SetSnapshot,
  docId: string,
  touched: Touched[],
): { label: string; detail?: string; exceptional?: boolean } {
  const doc = set.config.documents.find((d) => d.id === docId);
  const articles = new Set(touched.map((t) => t.article));
  for (const rule of doc?.amendment_rules ?? []) {
    if (rule.articles?.some((a) => articles.has(a))) return { label: rule.label, detail: rule.detail, exceptional: true };
  }
  return { label: doc?.default_rule?.label ?? "", detail: doc?.default_rule?.detail };
}

/** The articles a document's adoption rule answers for, in document order: those that triggered an exceptional rule, else all touched. */
export function ruleScope(set: SetSnapshot, docId: string, base: string[], edits: Edit[]): string[] {
  const touched = [
    ...new Set(
      articlesTouched(
        base,
        [...edits].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
      ).map((t) => t.article),
    ),
  ];
  const rules = set.config.documents.find((d) => d.id === docId)?.amendment_rules ?? [];
  const listed = rules.find((r) => r.articles?.some((a) => touched.includes(a)))?.articles;
  return touched
    .filter((a) => !listed || listed.includes(a))
    .map((article) => (article ? shortCite({ article, section: "" }) : "the opening text"));
}

/** The vote rule as the reader should see it: the configured `detail` (the actual rule) first, the `label` secondary; the label alone when there is no `detail`. */
export function ruleLines(proc: { label: string; detail?: string }): { primary: string; secondary?: string } {
  return proc.detail ? { primary: proc.detail, secondary: proc.label } : { primary: proc.label };
}

/** Status definition, its latest history entry (the vote) and the item's report placement, for a status chip. */
export function statusChipOf(
  set: SetSnapshot,
  p: SnapProposal,
): { def: StatusDef | null; entry: StatusEntry | null; placement: Placement | null } {
  const def = set.config.statuses.find((s) => s.id === p.status) ?? null;
  const voting = voteOpen(set, p);
  return {
    def: def && voting ? { ...def, label: voting } : def,
    entry: p.statusHistory.filter((h) => h.status === p.status).at(-1) ?? null,
    // An amendment has no placement of its own, but it leaves the report with an ancestor that was removed.
    placement: placementOf(set, p)?.placement ?? (def?.in_package === true && !placedInPackage(set, p, proposalsById(set)) ? "cut" : null),
  };
}

const countWords = (text: string): number => text.split(/\s+/).filter((w) => w.length > 0).length;

export function wordDelta(baseText: string, mergedText: string): number {
  return countWords(mergedText) - countWords(baseText);
}

const byIdCache = new WeakMap<SetSnapshot, Map<string, SnapProposal>>();
/** The set's proposals by id, built once per snapshot (the editor merges the same set again for every passage and swap check). */
const proposalsById = (set: SetSnapshot): Map<string, SnapProposal> => {
  let m = byIdCache.get(set);
  if (!m) byIdCache.set(set, (m = new Map(set.proposals.map((p) => [p.id, p]))));
  return m;
};

/** `order` swaps its two ids' positions; a pair that is not both selected leaves the list alone. */
export function orderIds(selIds: readonly string[], order?: [string, string]): string[] {
  const ids = [...selIds];
  if (order) {
    const [x, y] = order;
    const xi = ids.indexOf(x);
    const yi = ids.indexOf(y);
    if (xi >= 0 && yi >= 0) [ids[xi], ids[yi]] = [ids[yi]!, ids[xi]!];
  }
  return ids;
}

/** One document merged over `ids`, already in selection order (proposals that leave it alone contribute an empty edit list so order positions hold). */
export function mergeDocument(set: SetSnapshot, docId: string, ids: readonly string[]): MergeResult {
  const byId = proposalsById(set);
  const text = set.documents.find((d) => d.id === docId)!.base.text;
  return mergeEdits(
    splitlines(text),
    ids.map((id) => [id, (byId.get(id)?.edits[docId] ?? []) as unknown as Edit[]]),
  );
}

/** Re-merge with the pair's positions exchanged: if nothing moves, order cannot break this tie. */
export function isSwappable(set: SetSnapshot, docId: string, ids: readonly string[], soft: SoftConflict, segments: Segment[]): boolean {
  const alt = [...ids];
  const ai = alt.indexOf(soft.a);
  const bi = alt.indexOf(soft.b);
  [alt[ai], alt[bi]] = [alt[bi]!, alt[ai]!];
  return JSON.stringify(mergeDocument(set, docId, alt).segments) !== JSON.stringify(segments);
}

/** One warning per pair of declared alternatives that are both in `ids` (Combined and the Editor, SPEC §5). */
function alternativeWarnings(set: SetSnapshot, ids: readonly string[]): string[] {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    for (const alt of byId.get(id)?.alternatives ?? []) {
      // Declared on either side: a proposal written through the Worker names its alternatives on itself only (SPEC §5).
      if (!ids.includes(alt)) continue;
      const key = [id, alt].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(`Competing versions selected together: #${id} / #${alt}`);
    }
  }
  return out;
}

/**
 * Merge a selection over every document of the set. Pairs stay in selection
 * order (the soft-conflict tie-break, SPEC.md §6 step 3); `order` swaps its two ids' positions before merging.
 */
export function combineSet(set: SetSnapshot, selIds: string[], order?: [string, string]): CombineResult {
  const ids = orderIds(selIds, order);
  const perDoc: Record<string, MergeResult> = {};
  const numbering: Record<string, Projection> = {};
  for (const doc of set.documents) {
    perDoc[doc.id] = mergeDocument(set, doc.id, ids);
    numbering[doc.id] = projectNumbering(
      splitlines(doc.base.text),
      set.config.documents?.find((d) => d.id === doc.id)?.structure,
      perDoc[doc.id]!,
    );
  }
  const warnings: string[] = alternativeWarnings(set, ids);
  const orderSwaps: OrderSwap[] = [];
  for (const [docId, r] of Object.entries(perDoc)) {
    const title = set.config.documents.find((d) => d.id === docId)?.title ?? docId;
    for (const s of r.soft) {
      warnings.push(softText(title, s.a, s.b));
      orderSwaps.push({ doc: docId, a: s.a, b: s.b, swappable: isSwappable(set, docId, ids, s, r.segments) });
    }
  }
  return {
    perDoc,
    numbering,
    citations: structuralCitations(set, numbering, perDoc),
    status: combinedStatus(Object.values(perDoc)),
    warnings,
    orderSwaps,
  };
}

/** One document rebased onto its current base (SPEC.md §6, Inputs): string-text entry to the merge port. Callers pass full texts; `edits` are against the new base and rebuild `text`. `text` is null on conflict (as are `edits`). The trailing newline follows the inputs. */
export function rebaseProposal(
  oldText: string,
  newBaseText: string,
  proposalText: string,
): { result: "rebased" | "conflict" | "empty"; text: string | null; edits: Edit[] | null } {
  const got = rebase(splitlines(oldText), splitlines(newBaseText), splitlines(proposalText));
  if (got.result === "conflict") return { result: got.result, text: null, edits: null };
  const eol = oldText.endsWith("\n") || newBaseText.endsWith("\n") || proposalText.endsWith("\n") ? "\n" : "";
  return { result: got.result, text: got.text.join("\n") + eol, edits: got.edits };
}

import { combinedStatus, mergeEdits, rebase, splitlines, type Edit, type MergeResult } from "./merge/merge";
import type { SnapProposal, SetSnapshot, StatusDef, StatusEntry } from "./snapshot";

/** `swappable`: selection order actually breaks this tie (plain text before a heading block is fixed, SPEC §6). */
export type OrderSwap = { doc: string; a: string; b: string; swappable: boolean };

/** Plain wording for a soft conflict; `a` comes first. */
export const softText = (title: string, a: string, b: string): string =>
  `Changes #${a} and #${b} both add text after the same line of ${title}; #${a} comes first.`;

export type CombineResult = {
  perDoc: Record<string, MergeResult>;
  status: "clean" | "clean-ordered" | "conflict";
  warnings: string[];
  orderSwaps: OrderSwap[];
};

export type Touched = { article: string; section: string };

/** "VII" for "## Article VII – …", "Rule 8" for "## Rule 8 – …", else the heading text up to its first dash. */
export const articleToken = (heading: string): string => {
  if (heading.startsWith("## Article ")) {
    const rest = heading.slice("## Article ".length);
    return rest.split(/[\s–—-]+/)[0] ?? rest;
  }
  const numbered = /^##\s+(\S+\s+(?:\d+|[IVXLC]+))\b/.exec(heading);
  if (numbered) return numbered[1]!;
  const rest = heading.slice(3);
  return rest.split(/\s+[–—-]\s+/)[0]!.trim() || rest;
};

const SECTION_NUM = /^(?:\d+|[IVXLC]+|[A-Z])(?:\.[\dA-Za-z]+)*(?:\([\dA-Za-z]+\))*(?=[.:)]?(?:\s|$))/;
const DASH = /\s+[–—-]\s+/;
const isNumberedArticle = (a: string) => /^(?:[IVXLC]+|\d+)$/.test(a);
// The "Sec." / "Section" label only when a number follows ("Secretary" is a word, not a label).
const bareSection = (section: string) => section.replace(/^(?:Section|Sec\.?)(?=[\s\d])\s*/i, "");

/** "Art. VII §4", "Rule 8 §1"; the article alone when no section was touched. */
export const shortCite = (t: Touched): string => {
  const art = isNumberedArticle(t.article) ? `Art. ${t.article}` : t.article;
  const bare = bareSection(t.section);
  // "5. Meetings" -> "5", "4.1 Quorum" -> "4.1", "12(a) Votes" -> "12(a)", "1: Name" -> "1"; any other heading stays whole up to a dash.
  const sec = SECTION_NUM.exec(bare)?.[0] ?? bare.split(DASH)[0]!.trim();
  return sec ? `${art} §${sec}` : art;
};

/** "Article VII, Section 5", "Rule 8, Section 1"; a heading with no number is quoted; the article alone when no section was touched (RONR 57:14). */
export const formalCite = (t: Touched): string => {
  const art = isNumberedArticle(t.article) ? `Article ${t.article}` : t.article;
  if (!t.section) return art;
  const bare = bareSection(t.section);
  const num = SECTION_NUM.exec(bare)?.[0];
  return num ? `${art}, Section ${num}` : `${art}, “${bare.split(DASH)[0]!.trim()}”`;
};

/** Rank of an amendment-rule label within the set's documents (config order, strictest first); unknown labels sort last. */
export const ruleRank = (set: SetSnapshot, label: string): number => {
  const i = set.config.documents.flatMap((d) => (d.amendment_rules ?? []).map((r) => r.label)).indexOf(label);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
};

/** Context and headings consumed by each edit, in encounter order. */
export function articlesTouched(baseLines: string[], edits: Edit[]): Touched[] {
  const out: Touched[] = [];
  const seen = new Set<string>();
  for (const [i1, i2] of edits) {
    const start = Math.max(0, Math.min(i1, baseLines.length));
    const end = Math.max(start, Math.min(i2, baseLines.length));
    let aIdx = -1;
    for (let n = start - 1; n >= 0; n--) {
      if (baseLines[n]!.startsWith("## ")) { aIdx = n; break; }
    }
    let section = "";
    for (let n = start - 1; n > aIdx; n--) {
      if (baseLines[n]!.startsWith("### ")) { section = baseLines[n]!.slice(4); break; }
    }
    let article = aIdx >= 0 ? articleToken(baseLines[aIdx]!) : "";
    const emit = () => {
      const key = `${article}|${section}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ article, section });
      }
    };
    emit();
    for (let n = start; n < end; n++) {
      const line = baseLines[n]!;
      if (line.startsWith("## ")) {
        article = articleToken(line);
        section = "";
        emit();
      } else if (line.startsWith("### ")) {
        section = line.slice(4);
        emit();
      }
    }
  }
  return out;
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

/** The vote rule as the reader should see it: the configured `detail` (the actual rule) first, the `label` secondary; the label alone when there is no `detail`. */
export function ruleLines(proc: { label: string; detail?: string }): { primary: string; secondary?: string } {
  return proc.detail ? { primary: proc.detail, secondary: proc.label } : { primary: proc.label };
}

/** Status definition and its latest history entry (the vote), for a status chip. */
export function statusChipOf(set: SetSnapshot, p: SnapProposal): { def: StatusDef | null; entry: StatusEntry | null } {
  return {
    def: set.config.statuses.find((s) => s.id === p.status) ?? null,
    entry: p.statusHistory.filter((h) => h.status === p.status).at(-1) ?? null,
  };
}

const countWords = (text: string): number => text.split(/\s+/).filter((w) => w.length > 0).length;

export function wordDelta(baseText: string, mergedText: string): number {
  return countWords(mergedText) - countWords(baseText);
}

/**
 * Merge a selection over every document of the set. Pairs stay in selection
 * order (the soft-conflict tie-break, SPEC.md §6 step 3); proposals that leave
 * a document alone contribute an empty edit list so order positions hold.
 * `order` swaps its two ids' positions before merging.
 */
export function combineSet(set: SetSnapshot, selIds: string[], order?: [string, string]): CombineResult {
  const ids = [...selIds];
  if (order) {
    const [x, y] = order;
    const xi = ids.indexOf(x);
    const yi = ids.indexOf(y);
    if (xi >= 0 && yi >= 0) [ids[xi], ids[yi]] = [ids[yi]!, ids[xi]!];
  }
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const perDoc: Record<string, MergeResult> = {};
  const mergeDoc = (docId: string, text: string, order: string[]) =>
    mergeEdits(splitlines(text), order.map((id) => [id, ((byId.get(id)?.edits[docId] ?? []) as unknown as Edit[])]));
  for (const doc of set.documents) perDoc[doc.id] = mergeDoc(doc.id, doc.base.text, ids);
  const warnings: string[] = [];
  const orderSwaps: OrderSwap[] = [];
  const seenAlts = new Set<string>();
  for (const id of ids) {
    for (const alt of byId.get(id)?.alternatives ?? []) {
      // Declared on either side: a proposal written through the Worker names its alternatives on itself only (SPEC §5).
      if (ids.includes(alt)) {
        const key = [id, alt].sort().join("|");
        if (!seenAlts.has(key)) {
          seenAlts.add(key);
          warnings.push(`Declared alternatives selected together: #${id} / #${alt}`);
        }
      }
    }
  }
  for (const [docId, r] of Object.entries(perDoc)) {
    const title = set.config.documents.find((d) => d.id === docId)?.title ?? docId;
    const base = set.documents.find((d) => d.id === docId)!.base.text;
    for (const s of r.soft) {
      warnings.push(softText(title, s.a, s.b));
      // Re-merge with the pair's positions exchanged: if nothing moves, order cannot break this tie.
      const alt = [...ids];
      const ai = alt.indexOf(s.a);
      const bi = alt.indexOf(s.b);
      [alt[ai], alt[bi]] = [alt[bi]!, alt[ai]!];
      const swappable = JSON.stringify(mergeDoc(docId, base, alt).segments) !== JSON.stringify(r.segments);
      orderSwaps.push({ doc: docId, a: s.a, b: s.b, swappable });
    }
  }
  return { perDoc, status: combinedStatus(Object.values(perDoc)), warnings, orderSwaps };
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

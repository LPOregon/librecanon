// What is sent for a set made from a PDF: its config and its documents' texts, from the blocks found and what the admin chose in the
// review (SPEC.md §15 "Set up from a PDF"). The wording is the PDF's own. Only heading marks and line breaks are added, and the result is
// checked against the PDF's characters, so a fault in any step before this one is refused instead of stored.
import { composeDocument, importDocument, keepWhole } from "../admin";
import { documentProblems } from "../documentProblems";
import { INVISIBLE } from "../edit/paste";
import { splitSentences } from "../edit/split";
import { tooDeep } from "../markdown";
import { splitlines } from "../merge/merge";
import { HIDDEN, validateSetConfig } from "../setConfig";
import { CONFIG_FORMAT_V, type DocDef, type SetConfig } from "../snapshot";
import { STARTER_STATUSES, STARTER_TEMPLATE } from "../starterConfig";
import type { Block, Part, Role } from "./detect";
import { type RawPage, type Read, solid, type Span } from "./lines";

/**
 * What the admin changed: by block id, by the hyphen's offset, the patterns of printed lines put back (`readPages` has to be given the
 * same), and the indexes of the parts joined to the one before.
 */
export type Choices = {
  roles: Record<number, Role>;
  out: Record<number, boolean>;
  hyphens: Record<number, "join" | "keep">;
  kept: string[];
  joined: number[];
};
/** `documents`: one for each part, by the part's index. A joined part's is kept, for when it is parted again, and not used. */
export type Fields = {
  name: string;
  short: string;
  id: string;
  cycle: string;
  adopted: string;
  documents: Array<{ title: string; kind: string; vote: string }>;
};
/** What is wrong with a field: by its name, or for a document's by the part's index too ("title 0"). */
export type FieldProblems = Partial<Record<FieldName, string>>;
type FieldName = "name" | "short" | "id" | "cycle" | "adopted" | `${"title" | "kind" | "vote"} ${number}`;
export type Built = {
  config: SetConfig;
  files: Record<string, string>;
  lineCounts: number[]; // one for each document sent
  problems: string[];
  fieldProblems: FieldProblems;
  oddWords: Array<{ page: number; word: string }>;
  unsettled: number;
};

const MAX_ID = 40;

/** A name as a web address; "" when nothing usable is left. */
export function slug(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[\p{M}'’]/gu, "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  const whole = (words ?? []).join("-");
  // Cut between words, unless the first is too long by itself.
  const cut = whole.slice(0, MAX_ID + 1);
  return whole.length <= MAX_ID ? whole : cut.slice(0, cut.lastIndexOf("-") > 0 ? cut.lastIndexOf("-") : MAX_ID);
}

// ---- The fields

const KIND = /by-?laws?\b|platform|rules?\b|constitution|charter/i;

/** What the document calls itself in its title: the word on the site's first tab. */
function kindOf(title: string): string {
  const word = KIND.exec(title)?.[0].toLowerCase() ?? "";
  return ["Platform", "Rules", "Constitution", "Charter"].find((k) => k.toLowerCase().startsWith(word.slice(0, 4)) && word) ?? "Bylaws";
}

const MAX_LINE = 200;

/** What the fields hold before the admin types. The vote is never guessed (SPEC §15). */
export function firstFields(parts: Part[], org: { name?: string; short?: string } | undefined, year: string): Fields {
  const name = org?.name ?? "";
  return {
    name,
    short: org?.short ?? "",
    id: slug(name),
    cycle: year,
    adopted: "",
    documents: parts.map(({ blocks }) => {
      const found = visible(blocks.find((b) => b.role === "title" && !b.out)?.text ?? "").slice(0, MAX_LINE);
      const kind = kindOf(found);
      return { title: found || kind, kind, vote: "" };
    }),
  };
}

const SET_ID = /^[a-z0-9][a-z0-9-]*$/;

/** The same limits as `validateSetConfig`, in the words of the screen. */
function checkFields(fields: Fields, used: number[]): FieldProblems {
  const found: FieldProblems = {};
  const check = (at: FieldName, value: string, max: number, needed = true) => {
    if (!value) {
      if (needed) found[at] = "required";
    } else if (value.length > max) found[at] = `Use at most ${max} characters.`;
    else if (/[\r\n\u0000]/.test(value) || HIDDEN.test(value)) found[at] = "This has a character that cannot be used.";
  };
  for (const k of ["name", "short", "cycle"] as const) check(k, fields[k], MAX_LINE);
  check("adopted", fields.adopted, 500, false);
  check("id", fields.id, MAX_ID);
  if (!found.id && !SET_ID.test(fields.id)) found.id = "Use lower-case letters, digits and hyphens, starting with a letter or digit.";
  if (["admin", "constructor"].includes(fields.id)) found.id = "The site uses that word itself. Choose another.";
  for (const i of used) {
    const { title, kind, vote } = fields.documents[i]!;
    check(`title ${i}`, title, MAX_LINE);
    check(`kind ${i}`, kind, 40);
    check(`vote ${i}`, vote, MAX_LINE, false);
  }
  return found;
}

const trimmed = (f: Fields): Fields => ({
  name: visible(f.name),
  short: visible(f.short),
  id: f.id.trim(),
  cycle: visible(f.cycle),
  adopted: visible(f.adopted),
  documents: f.documents.map((d) => ({ title: visible(d.title), kind: visible(d.kind), vote: visible(d.vote) })),
});

// ---- The text

/** The bullet of Word's Symbol font: the PDF shows a bullet and says a private character that no other font has. */
const SYMBOL_BULLET = /\uF0B7/g;
/** A text as it is stored: what the import would take out of it is out, and the bullets are ones every font has. */
export const visible = (text: string): string => text.replace(INVISIBLE, "").replace(SYMBOL_BULLET, "•").replace(/\s+/g, " ").trim();

/** The offset in the file of each character of a block's text that a span counts, in order. */
function* offsets(spans: Span[]): Generator<number> {
  for (const [from, to] of spans) for (let at = from; at < to; at++) yield at;
}

/** The block's words, with the hyphens in `joined` taken out. */
function wording(block: Block, joined: Set<number>): string {
  if (!block.hyphens.some((h) => joined.has(h.at))) return visible(block.text);
  const at = offsets(block.spans);
  const kept = [...Array(block.text.length).keys()].map((i) => {
    const c = block.text[i]!;
    return /\s/.test(c) || !joined.has(at.next().value!) ? c : "";
  });
  return visible(kept.join(""));
}

const MARKS: Record<Role, string> = { title: "# ", level1: "## ", level2: "### ", text: "" };
const shown = (text: string): string => `“${text.length > 60 ? `${text.slice(0, 60)}…` : text}”`;

/** Why the app would not read these words as plain text, or null. */
function unusable(text: string): string | null {
  if (/^#{1,6}(\s|$)/.test(text)) return "starts with #, which the app reads as a heading";
  if (/^-{3,}$/.test(text)) return "is a line of dashes, which the app reads as markup";
  if (/\[\[[^\]]+\]\]/.test(text)) return "has [[ ]], which the app reads as a blank to fill in";
  if (/^\d{1,3}$/.test(text)) return "is only a number, which the app takes for a page number";
  if (tooDeep(text)) return "starts with too many > or list marks";
  if (text.includes("\uFFFD")) return "has a character that cannot be read";
  if (/[\u0000-\u001F\u007F-\u009F\uE000]/.test(text) || HIDDEN.test(text)) return "has a hidden character that cannot be stored";
  return null;
}

/** One document of the set: the part it starts with and those joined to it. */
type Group = { first: number; blocks: Array<{ block: Block; role: Role; text: string }> };

function groupsOf(parts: Part[], choices: Choices, joined: Set<number>): { groups: Group[]; left: Block[] } {
  const groups: Group[] = [];
  const left: Block[] = [];
  for (const [i, part] of parts.entries()) {
    const joins = i > 0 && choices.joined.includes(i);
    if (!joins) groups.push({ first: i, blocks: [] });
    for (const block of part.blocks) {
      if (choices.out[block.id] ?? block.out !== null) {
        left.push(block);
        continue;
      }
      // The title of a joined part heads its words in the one document.
      const role = choices.roles[block.id] ?? (joins && block.role === "title" ? "level1" : block.role);
      const text = wording(block, joined);
      if (text) groups.at(-1)!.blocks.push({ block, role, text });
    }
  }
  return { groups, left };
}

/** A problem that names its document, whose title may still be typed. */
type Problem = (title: string) => string;
/** One document's text, less the title where the PDF has none (`untitled`): that is a field, which may still change. */
type Body = { first: number; text: string; untitled: boolean; problems: Problem[] };

function bodyOf({ first, blocks }: Group): Body {
  const problems: Problem[] = [];
  const titles = blocks.filter((b) => b.role === "title");
  for (const { block, text } of titles.slice(1))
    problems.push((title) => `Page ${block.page}: ${shown(text)} is a second title in ${shown(title)}. Make it a heading, or text.`);
  if (titles.length && blocks[0]!.role !== "title")
    problems.push(
      () =>
        `Page ${titles[0]!.block.page}: ${shown(titles[0]!.text)} is the title, but other lines come before it. Leave those out, or make it a heading.`,
    );
  for (const { block, text } of blocks) {
    const why = unusable(text);
    if (why) problems.push(() => `Page ${block.page}: ${shown(text)} ${why}. Leave that line out, or use another copy of the PDF.`);
  }
  if (!blocks.some((b) => b.role !== "title")) problems.push((title) => `Nothing is left of ${shown(title)} but its title.`);
  const paragraphs = blocks.map(({ role, text }) =>
    role !== "text" ? MARKS[role] + text : (keepWhole(text) ? [text] : splitSentences(text)).join("\n"),
  );
  const text = `${paragraphs.join("\n\n")}\n`;
  const untitled = titles.length === 0;
  // The import keeps a text that is already as it stores them. What it would change has been named above, by page, or is a fault here.
  if (!problems.length) {
    const whole = (untitled ? "# Title\n\n" : "") + text;
    const imported = importDocument(whole);
    for (const p of new Set([...imported.errors, ...documentProblems(whole)])) problems.push((title) => `${shown(title)} ${p}.`);
    if (!problems.length && (imported.dropped.length || imported.text !== whole))
      problems.push((title) => `${shown(title)} would not be stored as it is shown here. Do not use this copy.`);
  }
  return { first, text, untitled, problems };
}

/** A letter that no English word has, between two that one does: the PDF's font gave the wrong character. Or a character with no meaning of its own. */
const ODD = /[A-Za-z](?:(?![\u0000-\u00FF])\p{L})+[A-Za-z]|\p{Co}/u;

const LOST = "Some of the text was lost in reading. Do not use this copy.";

/**
 * Whether the built texts hold the PDF's characters, every one in its order, with white space wherever a line ended. It starts again from
 * the PDF's items and never looks at the blocks' text, so it finds what any step between lost, doubled, moved or ran together.
 */
function keepsText(
  pages: RawPage[],
  read: Read,
  left: Block[],
  hyphens: { joined: Set<number>; at: Set<number> },
  bodies: Body[],
): boolean {
  const all = solid(pages.flatMap((p) => p.items.map((i) => i.str)).join(""));
  const gone = new Uint8Array(all.length);
  for (const [from, to] of [...read.removed.map((r) => r.span), ...left.flatMap((b) => b.spans)]) gone.fill(1, from, to);
  for (const at of hyphens.joined) gone[at] = 1;
  for (const m of all.matchAll(INVISIBLE)) gone.fill(1, m.index, m.index + m[0].length);

  // The line ends, as how many of the kept characters stand before each.
  const ends = new Set(read.lines.map((l) => l.span[1]).filter((end) => !hyphens.at.has(end - 1) && !/[/—–]/.test(all[end - 1]!)));
  const breaks = new Set<number>();
  const kept: string[] = [];
  for (let at = 0; at < all.length; at++) {
    if (ends.has(at)) breaks.add(kept.length);
    if (!gone[at]) kept.push(all[at]!);
  }

  const built = bodies
    .flatMap(({ text }) => splitlines(text))
    .map((l) => l.replace(/^#{1,3} /, ""))
    .join("\n");
  if (solid(built) !== kept.join("").replace(SYMBOL_BULLET, "•")) return false;
  const gaps = new Set<number>([0, kept.length]);
  let before = 0;
  for (const c of built) {
    if (/\s/.test(c)) gaps.add(before);
    else before += c.length;
  }
  return [...breaks].every((at) => gaps.has(at));
}

// ---- The config

/** How the document names and numbers its parts; nothing for Articles that hold Sections, which is what the app expects. */
function structureOf({ words, numbering }: Part): Pick<DocDef, "structure"> {
  if (!words || (words.level1 === "Article" && words.level2 === "Section")) return {};
  return { structure: { ...words, numbering, level2_marker: "N", item_markers: ["a."] } };
}

/** An id for each title, numbered where two would be the same. */
function idsOf(titles: string[]): string[] {
  const taken = new Set<string>();
  const next = new Map<string, number>();
  return titles.map((title) => {
    const base = slug(title) || "document";
    let id = base;
    for (let n = next.get(base) ?? 2; taken.has(id); next.set(base, ++n)) id = `${base.slice(0, MAX_ID - `-${n}`.length)}-${n}`;
    taken.add(id);
    return id;
  });
}

/** The texts as the review has them, and what is wrong with them. It takes time in a long file, and typing in a field changes none of it. */
export type Texts = { parts: Part[]; bodies: Body[]; whole: boolean; oddWords: Built["oddWords"]; unsettled: number };

export function buildTexts(pages: RawPage[], read: Read, parts: Part[], choices: Choices): Texts {
  const hyphens = parts.flatMap((p) => p.blocks).flatMap((b) => b.hyphens.map((h) => ({ ...h, block: b })));
  const choiceOf = (h: { at: number; choice: "join" | "keep" | null }) => choices.hyphens[h.at] ?? h.choice;
  const joined = new Set(hyphens.filter((h) => choiceOf(h) === "join").map((h) => h.at));
  const { groups, left } = groupsOf(parts, choices, joined);
  const bodies = groups.map(bodyOf);
  const out = new Set(left);
  return {
    parts,
    bodies,
    whole: keepsText(pages, read, left, { joined, at: new Set(hyphens.map((h) => h.at)) }, bodies),
    oddWords: groups.flatMap((g) =>
      g.blocks.flatMap(({ block, text }) =>
        text
          .split(" ")
          .filter((w) => ODD.test(w))
          .map((word) => ({ page: block.page, word })),
      ),
    ),
    unsettled: hyphens.filter((h) => !out.has(h.block) && choiceOf(h) === null).length,
  };
}

/** More documents than anyone could review here. The config takes 20 (`validateSetConfig`), and parts can be joined. */
const MOST_PARTS = 100;

export function buildSet({ parts, bodies, whole, oddWords, unsettled }: Texts, typed: Fields): Built {
  const fields = trimmed(typed);
  const used = bodies.map((b) => b.first);
  const fieldProblems = checkFields(fields, used);
  const sent = used.map((i) => fields.documents[i]!);
  const ids = idsOf(sent.map((d) => d.title));
  const config: SetConfig = {
    v: CONFIG_FORMAT_V,
    id: fields.id,
    name: fields.name,
    short: fields.short,
    cycle: fields.cycle,
    documents: sent.map(({ title, kind, vote }, k) => ({
      id: ids[k]!,
      file: `${ids[k]}.md`,
      title,
      kind,
      ...structureOf(parts[used[k]!]!),
      ...(vote ? { default_rule: { label: vote } } : {}),
    })),
    statuses: STARTER_STATUSES,
    template: STARTER_TEMPLATE,
  };
  const texts = bodies.map(({ text, untitled }, k) =>
    composeDocument({ front: [], text: (untitled ? `# ${sent[k]!.title}\n\n` : "") + text }, "", fields.adopted),
  );

  const problems = bodies.flatMap((b, k) => b.problems.map((say) => say(sent[k]!.title)));
  if (parts.length > MOST_PARTS) problems.push(`This PDF seems to hold ${parts.length} documents, which is more than can be set up here.`);
  if (!problems.length && !whole) problems.push(LOST);
  if (!problems.length && !Object.keys(fieldProblems).length) problems.push(...validateSetConfig(config).errors);
  return {
    config,
    files: Object.fromEntries(texts.map((text, k) => [`${ids[k]}.md`, text])),
    lineCounts: texts.map((text) => splitlines(text).length),
    problems,
    fieldProblems,
    oddWords,
    unsettled,
  };
}

/** Both steps, for a caller that has no use for them apart. */
export const build = (pages: RawPage[], read: Read, parts: Part[], choices: Choices, fields: Fields): Built =>
  buildSet(buildTexts(pages, read, parts, choices), fields);

// fast-check generators for properties.test.ts: documents in the adopted-text shape (SPEC.md §4) and small edits of them.
// A small vocabulary, so that texts share words and lines and merges collide.
import * as fc from "fast-check";

type Block = { head: string } | { sentences: string[] };
type Doc = { front: boolean; title: boolean; blocks: Block[] };

const BLANKS = ["[[x]]", "[[n]]"];
const word = fc.oneof(
  { weight: 9, arbitrary: fc.constantFrom("the", "party", "may", "shall", "meet", "vote", "chair", "members") },
  { weight: 1, arbitrary: fc.constantFrom(...BLANKS) },
  // Marks inside a word: a redline that cuts one of these in two reads as another change.
  { weight: 2, arbitrary: fc.constantFrom("5.3", "5.4", "3,500", "5,000", "Vice-Chair", "co-chair", "5.3,", "(Policy 5.3)") },
);
const sentence = fc.array(word, { minLength: 1, maxLength: 6 }).map((ws) => `${ws.join(" ").replace(/^./, (c) => c.toUpperCase())}.`);
const title = fc.constantFrom("Name", "Dues", "Officers", "Meetings");

const para = fc
  .record({
    item: fc.option(fc.constantFrom("(a) ", "(b) "), { freq: 4 }),
    s: fc.array(sentence, { minLength: 1, maxLength: 4 }),
  })
  .map(({ item, s }): Block => ({ sentences: item ? [item + s[0], ...s.slice(1)] : s }));

const section = fc.record({ title, paras: fc.array(para, { minLength: 1, maxLength: 2 }) });
const article = fc.record({ title, intro: fc.array(para, { maxLength: 1 }), sections: fc.array(section, { maxLength: 4 }) });

const doc: fc.Arbitrary<Doc> = fc
  .record({ front: fc.boolean(), title: fc.boolean(), articles: fc.array(article, { maxLength: 5 }) })
  .map(({ front, title, articles }) => ({
    front,
    title,
    blocks: articles.flatMap((a, i): Block[] => [
      { head: `## Article ${i + 1} – ${a.title}` },
      ...a.intro,
      ...a.sections.flatMap((s, k): Block[] => [{ head: `### Sec. ${k + 1}. ${s.title}` }, ...s.paras]),
    ]),
  }));

const at = fc.nat(40);
const edit = fc.oneof(
  fc.record({ op: fc.constant("word" as const), at, i: at, to: word }),
  fc.record({ op: fc.constant("add" as const), at, i: at, to: sentence }),
  fc.record({ op: fc.constant("drop" as const), at, i: at }),
  fc.record({ op: fc.constant("addSection" as const), at, to: section }),
  fc.record({ op: fc.constant("dropSection" as const), at }),
  fc.record({ op: fc.constant("rename" as const), at, to: title }),
  fc.record({ op: fc.constant("blank" as const), at, i: at }),
);
type Change = typeof edit extends fc.Arbitrary<infer T> ? T : never;

function apply(d: Doc, e: Change): Doc {
  const blocks = [...d.blocks];
  const where = (test: (b: Block) => boolean) => blocks.flatMap((b, i) => (test(b) ? [i] : []));
  const pick = (list: number[]) => (list.length ? list[e.at % list.length] : undefined);
  const paras = where((b) => "sentences" in b);
  if (e.op === "addSection") {
    // Before a heading, or at the end.
    const spots = [...where((b) => "head" in b), blocks.length];
    blocks.splice(pick(spots)!, 0, { head: `### Sec. 9. ${e.to.title}` }, ...e.to.paras);
  } else if (e.op === "dropSection" || e.op === "rename") {
    const k = pick(where((b) => "head" in b));
    if (k === undefined) return d;
    const { head } = blocks[k] as { head: string };
    if (e.op === "rename") blocks[k] = { head: head.replace(/\w+$/, e.to) };
    else {
      let end = k + 1;
      while (end < blocks.length && "sentences" in blocks[end]!) end++;
      blocks.splice(k, end - k);
    }
  } else {
    const k = pick(paras);
    if (k === undefined) return d;
    const sentences = [...(blocks[k] as { sentences: string[] }).sentences];
    const i = e.i % sentences.length;
    if (e.op === "add") sentences.splice(e.i % (sentences.length + 1), 0, e.to);
    else if (e.op === "drop") sentences.splice(i, 1);
    else if (e.op === "word") {
      const ws = sentences[i]!.slice(0, -1).split(" ");
      ws[e.at % ws.length] = e.to;
      sentences[i] = `${ws.join(" ")}.`;
    } else {
      const s = sentences[i]!;
      sentences[i] = BLANKS.some((b) => s.includes(b)) ? s.replace(/\[\[\w\]\]/, "vote") : `${s.slice(0, -1)} [[x]].`;
    }
    if (sentences.length) blocks[k] = { sentences };
    else blocks.splice(k, 1);
  }
  return { ...d, blocks };
}

function render(d: Doc): string[] {
  const parts = [
    ...(d.front ? [["---", "title: Bylaws", "---"]] : []),
    ...(d.title ? [["# Bylaws"]] : []),
    ...d.blocks.map((b) => ("head" in b ? [b.head] : b.sentences)),
  ];
  return parts.flatMap((p, i) => (i ? ["", ...p] : p));
}

/** A base text and `n` texts each derived from it by 0 to 4 small edits. */
export const variants = (n: number): fc.Arbitrary<{ base: string[]; sides: string[][] }> =>
  fc
    .tuple(doc, fc.array(fc.array(edit, { maxLength: 4 }), { minLength: n, maxLength: n }))
    .map(([d, all]) => ({ base: render(d), sides: all.map((es) => render(es.reduce(apply, d))) }));

export const text: fc.Arbitrary<string[]> = doc.map(render);

/** Lines of any shape, valid or not: for "does not throw" and the drawing functions. */
export const anyLines: fc.Arbitrary<string[]> = fc.array(
  fc.oneof(
    fc.constantFrom("", " ", "---", "# T", "## A", "### B", "- x", "(a) y", "1. z", "> q", "| t", "A vote.", "[[x]]", "[[", "]]"),
    fc.constantFrom("Vice-Chair", "QQBLANK", "QQBLANK0QQBLANK", "word. Word", "## ", "\u1EFF-a"),
    fc.string({ unit: "binary", maxLength: 12 }),
  ),
  { maxLength: 10 },
);

/** Any pasted string, weighted towards what the importer reads: heading words, numbers, marks, odd spaces and line ends. */
export const anyPaste: fc.Arbitrary<string> = fc.oneof(
  fc.string({ unit: "binary" }),
  fc
    .array(
      fc.oneof(
        { weight: 3, arbitrary: fc.constantFrom("\n", "\n\n", " ", "A", "a", "the", ". ", "Name", "Members vote.") },
        fc.constantFrom("\r\n", "\r", "\t", "#", "# ", "## ", "### ", "###", "---", "- ", "| ", "> ", "(a) ", "a. ", "1.", "1. ", "1.1 "),
        fc.constantFrom("Article I", "ARTICLE 2", "Section 1.", "Sec. 2.", "Proviso:", "-", "–", ":", "Sec.", "U.S.", '"', "[[x]]"),
        fc.constantFrom("\u00AD", "\u00A0", "\uFEFF", "\u200B", "\u2028", "\u0085", "\f", "\v", "\u0000", "\uFFFD", "\uE000", "é", "😀"),
        fc.constantFrom("word ".repeat(300), "x".repeat(2000)),
        fc.string({ unit: "binary", maxLength: 5 }),
      ),
      { maxLength: 30, size: "max" },
    )
    .map((parts) => parts.join("")),
);

const tinyLine = fc.constantFrom("A", "B", "C", "D", "");
const sound = (lines: string[]) => lines.every((l, i) => l !== "" || (i > 0 && i < lines.length - 1 && lines[i - 1] !== ""));
/** One-letter lines, each side dropping or rewording a few: adjacent changes by different sides, which `variants` seldom makes. */
export const tinyVariants = (n: number): fc.Arbitrary<{ base: string[]; sides: string[][] }> =>
  fc
    .array(tinyLine, { minLength: 2, maxLength: 8 })
    .filter(sound)
    .chain((base) =>
      fc
        .array(fc.array(fc.option(fc.constantFrom("X", "", "X\n\nY"), { freq: 4 }), { minLength: base.length, maxLength: base.length }), {
          minLength: n,
          maxLength: n,
        })
        .map((all) => ({
          base,
          sides: all.map((ops) => base.flatMap((l, i) => (ops[i] === null ? [l] : ops[i] === "" ? [] : ops[i]!.split("\n")))),
        }))
        .filter(({ sides }) => sides.every(sound)),
    );

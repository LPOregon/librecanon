// Property tests of the pure logic. PROPERTY_RUNS=5000 hunts longer (add --testTimeout=600000).
import { readFileSync } from "node:fs";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { importDocument } from "./admin";
import { pastedWording } from "./edit/paste";
import { linesOfWording } from "./edit/split";
import { isDecided } from "./decision";
import { documentProblems } from "./documentProblems";
import { build, type Choices, firstFields, visible } from "./importPdf/build";
import { type Block, detect, type Role } from "./importPdf/detect";
import { readPages, solid, type Span } from "./importPdf/lines";
import { anyPages } from "./importPdf/testkit";
import { validateSetConfig } from "./setConfig";
import { MAX_TIED, tieChoices, tiedTogether, tieGroups, unselectedCompanions } from "./goesWith";
import { agendaOf, inNewOrder, leftToDecide, nextItem } from "./meeting";
import { inputProblems, mergedProblems } from "./merge/blank-lines";
import { editsOf } from "./merge/difflib";
import { merge, mergedLines, mergeEdits, rebase, splitlines, statusOf, type Edit } from "./merge/merge";
import { textBlocks } from "./outline";
import { heldOver } from "./proposalView";
import {
  bodyStart,
  cleanPieces,
  composedLine,
  diffWithBlanks,
  editBlocks,
  gathered,
  groupHunks,
  joinedHunks,
  paragraphsOf,
  passageBlocks,
  proposedHunks,
  sentenceDiff,
  separated,
  type DiffPart,
} from "./redline";
import { competingIds, selectableIds } from "./select";
import type { SetSnapshot, Snapshot, SnapProposal } from "./snapshot";
import { anyLines, anyPaste, text, tinyVariants, variants } from "./testgen";
import { wordDiff } from "./wordDiff";

if (process.env.PROPERTY_RUNS) fc.configureGlobal({ numRuns: Number(process.env.PROPERTY_RUNS) });

/** Sides in selection order, named a, b, c. */
const named = (sides: string[][]): Array<[string, string[]]> => sides.map((s, i) => [String.fromCharCode(97 + i), s]);
const oneToThree = fc.integer({ min: 1, max: 3 }).chain(variants);
/** A text and another: usually a small edit of it, sometimes unrelated. */
const pair = fc.oneof(
  { weight: 4, arbitrary: variants(1).map((v) => [v.base, v.sides[0]!] as const) },
  { weight: 1, arbitrary: fc.tuple(text, text) },
);
const anyPair = fc.oneof(pair, fc.tuple(anyLines, anyLines));

/** One side of a diff as a string: `drop` is the other side's change. */
const sideOf = (parts: DiffPart[], drop: "del" | "ins") =>
  parts
    .filter((p) => p.change !== drop)
    .flatMap((p) => p.tokens)
    .map((t) => ("blank" in t ? `[[${t.blank}]]` : t.text))
    .join("");
const wordsOf = (s: string) => s.split(/\s+/).filter(Boolean);
const nonBlank = (lines: string[]) => lines.filter((l) => l.trim() !== "");
const unheaded = (lines: string[]) => nonBlank(lines).map((l) => l.replace(/^#{2,3} /, ""));

describe("generators", () => {
  it("every generated text and variant passes inputProblems", () => {
    return fc.assert(
      fc.property(variants(1), text, ({ base, sides }, other) => {
        for (const t of [base, ...sides, other]) expect(inputProblems(t)).toEqual([]);
      }),
    );
  });
});

describe("merge", () => {
  it("one side merges to that side and never conflicts", () => {
    return fc.assert(
      fc.property(pair, fc.boolean(), ([base, side], words) => {
        const r = merge(base, [["a", side]], words);
        expect(statusOf(r)).not.toBe("conflict");
        expect(mergedLines(base, r)).toEqual(side);
      }),
    );
  });

  it("segments tile the base", () => {
    return fc.assert(
      fc.property(oneToThree, fc.boolean(), ({ base, sides }, words) => {
        let end = 0;
        for (const s of merge(base, named(sides), words).segments) {
          expect(s.base[0]).toBe(end);
          // A change may sit at one place (an insertion); an untouched run always covers lines.
          if (s.kind === "base") expect(s.base[1]).toBeGreaterThan(end);
          else expect(s.base[1]).toBeGreaterThanOrEqual(end);
          end = s.base[1];
        }
        expect(end).toBe(base.length);
      }),
    );
  });

  it("swapping two sides keeps the conflict verdict, and the lines of a result that needs no order", () => {
    return fc.assert(
      fc.property(variants(2), ({ base, sides }) => {
        const [a, b] = named(sides);
        const ab = merge(base, [a!, b!]);
        const ba = merge(base, [b!, a!]);
        expect(statusOf(ba) === "conflict").toBe(statusOf(ab) === "conflict");
        if (statusOf(ab) === "clean") expect(mergedLines(base, ba)).toEqual(mergedLines(base, ab));
      }),
    );
  });

  it("a side equal to the base changes nothing", () => {
    return fc.assert(
      fc.property(pair, ([base, side]) => {
        const alone = mergedLines(base, merge(base, [["a", side]]));
        for (const sides of [
          [side, base],
          [base, side],
        ])
          expect(mergedLines(base, merge(base, named(sides)))).toEqual(alone);
      }),
    );
  });

  it("two identical sides merge like one", () => {
    return fc.assert(
      fc.property(pair, ([base, side]) => {
        expect(mergedLines(base, merge(base, named([side, side])))).toEqual(mergedLines(base, merge(base, [["a", side]])));
      }),
    );
  });

  const seamed = ({ base, sides }: { base: string[]; sides: string[][] }, words = true) => {
    const lines = mergedLines(base, merge(base, named(sides), words));
    if (lines) expect(inputProblems(lines)).toEqual([]);
    if (sides.length === 2) {
      const r = rebase(base, sides[0]!, sides[1]!);
      if (r.result !== "conflict") expect(inputProblems(r.text)).toEqual([]);
    }
  };

  // Once merged clean to ["", "D"]: each side strikes one line of a two-line paragraph.
  it("clean merged text never starts blank or has two blank lines in a row", () => {
    const once = (base: string[], ...sides: string[][]): [{ base: string[]; sides: string[][] }, boolean] => [{ base, sides }, true];
    return fc.assert(fc.property(fc.oneof(oneToThree, fc.integer({ min: 2, max: 3 }).chain(tinyVariants)), fc.boolean(), seamed), {
      examples: [
        once(["B", "C", "", "D"], ["C", "", "D"], ["B", "", "D"]),
        // A replacement that brings its own blank line beside another side's strike.
        once(["A", "", "B", "C", "", "D"], ["A", "", "C", "", "D"], ["A", "", "B", "", "X", "", "D"]),
        once(["B", "C", "", "D"], ["C", "", "D"], ["B", "", "X", "", "D"]),
      ],
    });
  });

  it("clean merged text loses no paragraph break any input had", () => {
    // mergedProblems knows lines by their words, so a repeated sentence would read as a lost break: texts with repeats are skipped.
    const distinct = (t: string[]) => {
      const lines = nonBlank(t).filter((l) => l !== "---");
      return new Set(lines).size === lines.length;
    };
    return fc.assert(
      fc.property(oneToThree, ({ base, sides }) => {
        fc.pre([base, ...sides].every(distinct));
        const lines = mergedLines(base, merge(base, named(sides)));
        if (!lines) return;
        // A pair some input already writes together is that input's own join, not a loss. Doubled and leading blanks are the property above.
        const joined = new Set([base, ...sides].flatMap((t) => t.slice(1).map((l, i) => `${t[i]}\n${l}`)));
        const lost = mergedProblems(lines, [base, ...sides]).filter((p) => {
          const at = Number(/^lost paragraph break after line (\d+)/.exec(p)?.[1] ?? 0);
          return at > 0 && !joined.has(`${lines[at - 1]}\n${lines[at]}`);
        });
        expect(lost).toEqual([]);
      }),
    );
  });
});

describe("rebase", () => {
  it("onto the same base returns the proposal, empty exactly when it changes nothing", () => {
    return fc.assert(
      fc.property(pair, ([old, proposal]) => {
        const r = rebase(old, old, proposal);
        expect(r.text).toEqual(proposal);
        expect(r.result).toBe(editsOf(old, proposal).length ? "rebased" : "empty");
      }),
    );
  });

  it("of an unchanged proposal is empty and reads as the new base", () => {
    return fc.assert(
      fc.property(pair, ([old, next]) => {
        expect(rebase(old, next, old)).toEqual({ result: "empty", text: next, edits: [] });
      }),
    );
  });

  it("when not a conflict, its edits applied to the new base give its text", () => {
    return fc.assert(
      fc.property(variants(2), ({ base, sides: [next, proposal] }) => {
        const r = rebase(base, next!, proposal!);
        if (r.result === "conflict") return;
        expect(mergedLines(next!, mergeEdits(next!, [["p", r.edits]]))).toEqual(r.text);
        expect(r.result === "empty").toBe(r.text.join("\n") === next!.join("\n") && r.text.length === next!.length);
      }),
    );
  });
});

describe("drawing", () => {
  const lossless = ([old, next]: readonly [string[], string[]]) => {
    for (const diff of [diffWithBlanks, sentenceDiff]) {
      for (const parts of [diff(old, next), gathered(diff(old, next))]) {
        expect(sideOf(parts, "ins")).toBe(old.join("\n"));
        expect(sideOf(parts, "del")).toBe(next.join("\n"));
      }
    }
  };

  // Once drew "\u1EFF-a" as "-\u1EFFa": wordDiff's hyphen stand-in met the same letter in the text.
  it("a diff, gathered or not, loses nothing and draws nothing twice", () => {
    return fc.assert(fc.property(anyPair, lossless), { examples: [[[[], ["\u1EFF-a"]]]] });
  });

  // "5.3" was once drawn as "5", "." and "3", and "3,500" against "5,000" as two changes.
  it("a word diff never cuts a number or a hyphenated word in two", () => {
    // In Latin letters: the library's own words are of no others.
    const whole = /[a-z\d]+(?:(?:-|(?<=\d)[.,](?=\d))[a-z\d]+)+/gi;
    return fc.assert(
      fc.property(anyPair, ([old, next]) => {
        const parts = wordDiff(old.join("\n"), next.join("\n"));
        for (const side of ["added", "removed"] as const) {
          const shown = parts.filter((p) => !p[side]);
          const text = shown.map((p) => p.value).join("");
          let at = 0;
          const cuts = new Set(shown.map((p) => (at += p.value.length)));
          for (const m of text.matchAll(whole))
            for (let i = m.index + 1; i < m.index + m[0].length; i++)
              expect(cuts.has(i), `${m[0]} is cut in ${JSON.stringify(parts)}`).toBe(false);
        }
      }),
    );
  });

  it("separated only puts one space between a struck run and the added run after it", () => {
    return fc.assert(
      fc.property(anyPair, ([old, next]) => {
        const parts = sentenceDiff(old, next);
        const space = { change: "same", tokens: [{ text: " " }] };
        // Added punctuation stands against the word before it.
        const punctuated = parts.some(
          (p, i) =>
            p.change === "ins" &&
            parts[i - 1]?.change === "del" &&
            /^[.,;:!?)”’]/.test(JSON.stringify(p.tokens[0] ?? "").replace(/^\{"text":"/, "")),
        );
        const expected = parts.flatMap((p, i) => (p.change === "del" && parts[i + 1]?.change === "ins" ? [p, space] : [p]));
        if (!punctuated) expect(separated(parts)).toEqual(expected);
        // Either way no words are lost and none change sides.
        // The space both runs end in follows them once, so a run's last space is no part of the comparison.
        const words = (list: typeof parts, side: string) =>
          list
            .filter((p) => p.change === side)
            .map((p) =>
              p.tokens
                .map((t) => ("text" in t ? t.text : JSON.stringify(t)))
                .join("")
                .replace(/ $/, ""),
            );
        for (const side of ["del", "ins"]) expect(words(separated(parts), side)).toEqual(words(parts, side));
      }),
      {
        examples: [
          [
            [
              ["## Article 1 – Name", "", "### Sec. 1. Name", "", "The.", "", "## Article 2 – Officers"],
              ["## Article 1 – Name", "", "### Sec. 1. Name", "", "The.", "", "### Sec. 2. Officers", "", "The."],
            ],
          ],
        ],
      },
    );
  });

  it("groupHunks puts every change in exactly one hunk, in order", () => {
    return fc.assert(
      fc.property(oneToThree, ({ base, sides }) => {
        const { segments } = merge(base, named(sides));
        const grouped = groupHunks(segments).flatMap((h) => h.segments);
        const changes = segments.filter((s) => s.kind !== "base");
        expect(grouped.length).toBe(changes.length);
        grouped.forEach((s, i) => expect(s).toBe(changes[i]));
      }),
    );
  });

  it("joinedHunks and proposedHunks keep every change that shows words, once, in order", () => {
    return fc.assert(
      fc.property(oneToThree, ({ base, sides }) => {
        const { segments } = merge(base, named(sides));
        const changes = segments.filter((s) => s.kind !== "base");
        for (const hunks of [joinedHunks(base, segments), proposedHunks(base, segments)]) {
          const kept = hunks.flatMap((h) => h.segments.map((s) => changes.indexOf(s)));
          expect(kept).toEqual([...new Set(kept)].sort((a, b) => a - b));
          expect(kept).not.toContain(-1);
          // Only a change of blank lines alone may be left out.
          for (const [i, s] of changes.entries())
            if (!kept.includes(i))
              expect([s.kind, ...nonBlank(base.slice(...s.base)), ...nonBlank("lines" in s ? s.lines : [])]).toEqual(["edit"]);
        }
      }),
    );
  });

  it("passageBlocks keeps the old and new wording, heading marks aside", () => {
    return fc.assert(
      fc.property(pair, fc.boolean(), ([old, next], joined) => {
        const blocks = passageBlocks(old, next, joined);
        if (!blocks) return;
        expect(wordsOf(blocks.map((b) => sideOf(b.parts, "ins")).join(" "))).toEqual(wordsOf(unheaded(old).join(" ")));
        expect(wordsOf(blocks.map((b) => sideOf(b.parts, "del")).join(" "))).toEqual(wordsOf(unheaded(next).join(" ")));
      }),
    );
  });

  it("paragraphsOf cuts a redline without losing or repeating any of it", () => {
    return fc.assert(
      fc.property(anyPair, ([old, next]) => {
        for (const parts of [diffWithBlanks(old, next), sentenceDiff(old, next)]) {
          const blocks = paragraphsOf(parts);
          const cut = blocks.flatMap((b) => b.parts);
          expect(sideOf(cut, "ins")).toBe(sideOf(parts, "ins"));
          expect(sideOf(cut, "del")).toBe(sideOf(parts, "del"));
          const lines = blocks.flatMap((b) => b.line ?? []);
          expect(new Set(lines).size).toBe(lines.length);
        }
      }),
    );
  });

  it("editBlocks keeps both wordings and gives each new blank its own owners", () => {
    return fc.assert(
      fc.property(pair, fc.boolean(), ([old, next], joined) => {
        const owners = next.map((l, i) => [...l.matchAll(/\[\[[^[\]]+\]\]/g)].map((_, k) => [`${i}.${k}`]));
        const blocks = editBlocks(old, { kind: "edit", base: [0, old.length], lines: next, from: ["a"], blankOwners: owners }, joined);
        expect(wordsOf(blocks.map((b) => sideOf(b.parts, "ins")).join(" "))).toEqual(
          wordsOf((passageBlocks(old, next, joined) ? unheaded(old) : old).join(" ")),
        );
        expect(wordsOf(blocks.map((b) => sideOf(b.parts, "del")).join(" "))).toEqual(
          wordsOf((passageBlocks(old, next, joined) ? unheaded(next) : next).join(" ")),
        );
        const drawn = blocks
          .flatMap((b) => b.parts)
          .filter((p) => p.change !== "del")
          .flatMap((p) => p.tokens)
          .flatMap((t) => ("blank" in t ? [t.owners] : []));
        expect(drawn).toEqual(owners.flat());
      }),
    );
  });

  it("cleanPieces holds every line of the merged text once, in order", () => {
    return fc.assert(
      fc.property(oneToThree, ({ base, sides }) => {
        const { segments } = merge(base, named(sides));
        const expected = segments.flatMap<unknown>((s) =>
          s.kind === "conflict" ? [s] : nonBlank(s.kind === "base" ? base.slice(...s.base) : s.lines),
        );
        const drawn = cleanPieces(base, segments).flatMap<unknown>((p) =>
          p.kind === "conflict" ? [p] : nonBlank(p.kind === "base" ? base.slice(...p.base) : p.lines),
        );
        expect(drawn).toEqual(expected);
      }),
    );
  });
});

describe("outline and import", () => {
  it("textBlocks are in order and hold each non-blank body line once, the # title aside", () => {
    return fc.assert(
      fc.property(fc.oneof(text, anyLines), (lines) => {
        const held = textBlocks(lines).flatMap((b) => (b.kind === "heading" ? [b.line] : b.lines.map((_, i) => b.start + i)));
        const body = lines.flatMap((l, i) => (i >= bodyStart(lines) && l.trim() !== "" && !l.startsWith("# ") ? [i] : []));
        expect(held).toEqual(body);
      }),
    );
  });

  it("importDocument refuses, or returns text that passes inputProblems", () => {
    const stored = fc.oneof(
      fc.constant(""),
      text.map((t) => t.join("\n")),
      anyPaste,
    );
    return fc.assert(
      fc.property(anyPaste, stored, (source, was) => {
        const built = importDocument(source, was);
        if (!built.errors.length) expect(inputProblems(splitlines(built.text))).toEqual([]);
      }),
    );
  });

  it("pasted wording becomes lines that pass inputProblems", () => {
    return fc.assert(
      fc.property(anyPaste, (source) => {
        expect(inputProblems(linesOfWording(pastedWording(source)))).toEqual([]);
      }),
    );
  });
});

describe("a PDF's text", () => {
  const cut = (text: string, spans: Span[]) => spans.map(([from, to]) => text.slice(from, to)).join("");
  /** The spans, in order, are the whole of 0 to `end`, with nothing twice. */
  const tile = (spans: Span[], end: number) => {
    let at = 0;
    for (const [from, to] of spans.toSorted((a, b) => a[0] - b[0])) {
      expect(from).toBe(at);
      expect(to).toBeGreaterThan(from);
      at = to;
    }
    expect(at).toBe(end);
  };

  it("is in the lines and what was removed, and then in the blocks, each character once and in order", async () => {
    // The cases that are hard to count right must come up, or this passes on nothing.
    const seen = {
      footers: 0,
      numbers: 0,
      splitBlocks: 0,
      sharedLines: 0,
      wrappedHeadings: 0,
      contents: 0,
      parts: 0,
      hyphens: 0,
      spacedItems: 0,
    };
    await fc.assert(
      fc.property(anyPages, (pages) => {
        const items = pages.flatMap((p) => p.items.map((i) => i.str));
        const all = solid(items.join(""));
        const read = readPages(pages);
        tile(
          [...read.lines, ...read.removed].map((l) => l.span),
          all.length,
        );
        for (const l of [...read.lines, ...read.removed]) expect(solid(l.text)).toBe(all.slice(...l.span));

        const parts = detect(read);
        const blocks = parts.flatMap((p) => p.blocks);
        tile([...read.removed.map((r) => r.span), ...blocks.flatMap((b) => b.spans)], all.length);
        // In the PDF's order, over all the parts.
        const starts = blocks.flatMap((b) => b.spans.map(([from]) => from));
        expect(starts).toEqual(starts.toSorted((a, b) => a - b));
        expect(blocks.map((b) => b.id)).toEqual(blocks.map((b) => b.spans[0]![0]));
        const lineEnds = new Set(read.lines.map((l) => l.span[1]));
        for (const b of blocks) {
          expect(solid(b.text)).toBe(cut(all, b.spans));
          for (const h of b.hyphens) expect(all[h.at]).toMatch(/[-‐\u00AD]/);
          for (const at of b.breaks) expect(lineEnds.has(at)).toBe(true);
          // Each line of the block but the last is a break.
          const held = read.lines.filter((l) => b.spans.some(([from, to]) => from < l.span[1] && to > l.span[0]));
          expect(b.breaks).toHaveLength(held.length - 1);
        }

        const count = (test: (b: Block) => boolean) => blocks.filter(test).length;
        seen.footers += read.removed.filter((r) => r.why === "header or footer").length;
        seen.numbers += read.removed.filter((r) => r.why === "line number").length;
        seen.splitBlocks += count((b) => b.spans.length > 1);
        seen.sharedLines += count((b) => !lineEnds.has(b.spans.at(-1)![1]));
        seen.wrappedHeadings += count((b) => b.role.startsWith("level") && b.breaks.length > 0);
        seen.contents += count((b) => b.out === "contents");
        seen.parts += Number(parts.length > 1);
        seen.hyphens += blocks.flatMap((b) => b.hyphens).length;
        seen.spacedItems += items.filter((s) => s === " ").length;
      }),
    );
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(0);
  });

  it("is built whole whatever the review chose, or refused with the reason", async () => {
    const seen = { sent: 0, refused: 0, leftOut: 0, putBack: 0, printed: 0, joined: 0, hyphens: 0, twoDocuments: 0 };
    const choice = fc.record({
      role: fc.option(fc.constantFrom<Role>("title", "level1", "level2", "text"), { freq: 2 }),
      out: fc.option(fc.boolean(), { freq: 2 }),
    });
    const review = fc.record({
      picked: fc.array(fc.tuple(fc.nat(), choice), { maxLength: 3 }),
      restored: fc.option(fc.nat(), { freq: 2 }), // one of the contents lines
      hyphen: fc.option(fc.constantFrom<"join" | "keep">("join", "keep"), { freq: 2 }),
      join: fc.boolean(),
      untitled: fc.boolean(),
      putBack: fc.array(fc.nat(), { maxLength: 2 }), // patterns of the lines printed on every page
    });
    await fc.assert(
      fc.property(anyPages, review, (pages, { picked, restored, hyphen, join, untitled, putBack }) => {
        const patterns = [...new Set(readPages(pages).removed.map((r) => r.pattern))];
        const kept = patterns.length ? putBack.map((i) => patterns[i % patterns.length]!) : [];
        const read = readPages(pages, kept);
        expect(read.removed.filter((r) => kept.includes(r.pattern))).toEqual([]);
        tile(
          [...read.lines, ...read.removed].map((l) => l.span),
          solid(pages.flatMap((p) => p.items.map((i) => i.str)).join("")).length,
        );
        const parts = detect(read);
        const blocks = parts.flatMap((p) => p.blocks);
        const choices: Choices = { roles: {}, out: {}, hyphens: {}, kept, joined: join ? parts.map((_, i) => i).slice(1) : [] };
        // The generator's contents list stands before the title, and nothing may: put back, it needs the title made a heading.
        if (untitled) for (const b of blocks) if (b.role === "title") choices.roles[b.id] = "level1";
        for (const [at, { role, out }] of blocks.length ? picked : []) {
          const block = blocks[at % blocks.length]!;
          if (role) choices.roles[block.id] = role;
          if (out !== null) choices.out[block.id] = out;
        }
        const listed = blocks.filter((b) => b.out);
        if (restored !== null && listed.length) choices.out[listed[restored % listed.length]!.id] = false;
        if (hyphen) for (const h of blocks.flatMap((b) => b.hyphens)) choices.hyphens[h.at] = hyphen;
        const fields = firstFields(parts, { name: "The Party", short: "Party" }, "2027");
        const built = build(pages, read, parts, choices, fields);
        if (built.problems.length || Object.keys(built.fieldProblems).length) return void seen.refused++;

        // What stands in the files is what the blocks kept have, less the marks, the titles added and the hyphens joined.
        const left = (b: Block) => choices.out[b.id] ?? b.out !== null;
        const wanted = parts.map((part) =>
          part.blocks
            .filter((b) => !left(b))
            .map((b) => {
              const gone = new Set(b.hyphens.filter((h) => (choices.hyphens[h.at] ?? h.choice) === "join").map((h) => h.at));
              const at = b.spans.flatMap(([from, to]) => Array.from({ length: to - from }, (_, i) => from + i));
              return [...solid(b.text).split("").entries()].filter(([i]) => !gone.has(at[i]!)).map(([, c]) => c);
            })
            .flat()
            .join(""),
        );
        const texts = Object.values(built.files).map((file) => {
          const lines = file.split("\n");
          // A title may have lost a hyphen.
          const bare = (text: string) => solid(text).replaceAll("-", "");
          const own = blocks.some(
            (b) => !left(b) && (choices.roles[b.id] ?? b.role) === "title" && bare(`#${visible(b.text)}`) === bare(lines[0]!),
          );
          return solid((own ? lines : lines.slice(1)).map((l) => l.replace(/^#{1,3} /, "")).join(""));
        });
        expect(texts.join("")).toBe(solid(visible(wanted.join(""))));
        for (const file of Object.values(built.files)) expect(documentProblems(file)).toEqual([]);
        expect(validateSetConfig(built.config).errors).toEqual([]);

        seen.sent++;
        seen.leftOut += Number(blocks.some((b) => !b.out && left(b)));
        seen.putBack += Number(blocks.some((b) => b.out && !left(b)));
        seen.printed += Number(kept.length > 0);
        seen.joined += Number(join && parts.length > 1);
        seen.hyphens += Number(Object.keys(choices.hyphens).length > 0);
        seen.twoDocuments += Number(built.config.documents.length > 1);
      }),
      { numRuns: 300 },
    );
    for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(0);
  });
});

describe("any input", () => {
  it("no merge, rebase or drawing function throws", () => {
    return fc.assert(
      fc.property(anyLines, anyLines, anyLines, fc.boolean(), (base, a, b, words) => {
        const r = merge(base, named([a, b]), words);
        statusOf(r);
        mergedLines(base, r);
        rebase(base, a, b);
        for (const diff of [diffWithBlanks, sentenceDiff]) paragraphsOf(separated(gathered(diff(a, b))));
        groupHunks(r.segments);
        joinedHunks(base, r.segments);
        proposedHunks(base, r.segments);
        cleanPieces(base, r.segments);
        for (const s of r.segments) if (s.kind === "edit") editBlocks(base.slice(...s.base), s, words);
        passageBlocks(a, b, words);
        textBlocks(base);
      }),
    );
  });
});

describe("the meeting's agenda", () => {
  const DAY = "2026-12-25";
  const party = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets.find(
    (s) => s.id === "birthday-party",
  )!;
  const ids = party.proposals.map((p) => p.id);
  /** The record with some proposals decided, some put under another, and the two orders holding any ids, known or not. */
  const record = fc
    .record({
      decided: fc.subarray(ids),
      held: fc.subarray(ids),
      under: fc.array(fc.tuple(fc.nat(ids.length - 1), fc.nat(ids.length - 1)), { maxLength: 6 }),
      agenda_order: fc.shuffledSubarray([...ids, "gone"]),
      report_order: fc.shuffledSubarray([...ids, "gone"]),
    })
    .map(({ decided, held, under, ...orders }): SetSnapshot => {
      // Only under an earlier one that is top-level, so there is no circle.
      const parent = new Map(under.filter(([a, b]) => b < a).map(([a, b]) => [ids[a]!, ids[b]!]));
      const status = (id: string) => (parent.has(id) ? "adopted" : "recommended");
      return {
        ...party,
        config: { ...party.config, ...orders },
        proposals: party.proposals.map((p) => ({
          ...p,
          parentId: parent.has(parent.get(p.id) ?? "") ? undefined : parent.get(p.id),
          ...(held.includes(p.id) && {
            stateHistory: [{ id: "9", event: "held-over", by: "Ruth", date: DAY, to: "2027-02-04", note: "Waiting." }],
          }),
          ...(decided.includes(p.id) && {
            locked: true,
            status: status(p.id),
            statusHistory: [{ id: "10", status: status(p.id), date: DAY, by: "Ruth", consensus: true }],
          }),
        })) as SetSnapshot["proposals"],
      };
    });

  it("holds the same items whatever the order, each once, an amendment before what it amends", () => {
    fc.assert(
      fc.property(record, (set) => {
        const agenda = agendaOf(set, DAY);
        const plain = agendaOf({ ...set, config: { ...set.config, agenda_order: [], report_order: [] } }, DAY);
        expect(agenda.toSorted()).toEqual(plain.toSorted());
        expect(new Set(agenda).size).toBe(agenda.length);
        for (const p of set.proposals)
          if (p.parentId && agenda.includes(p.id) && agenda.includes(p.parentId))
            expect(agenda.indexOf(p.id)).toBeLessThan(agenda.indexOf(p.parentId));
      }),
    );
  });
  it("a new order loses nothing of a running meeting, and Next never names what is settled", () => {
    fc.assert(
      fc.property(record, fc.shuffledSubarray(ids), (set, items) => {
        const now = inNewOrder(set, items, DAY);
        for (const id of items) expect(now.filter((x) => x === id)).toHaveLength(1);
        const left = leftToDecide(set, { items: now, since: 0 }, DAY);
        for (const cur of [null, ...now]) {
          const next = nextItem({ items: now, cur }, left);
          if (next === null) expect(left.filter((id) => id !== cur)).toEqual([]);
          else {
            const p = set.proposals.find((x) => x.id === next)!;
            expect([p.state, isDecided(set, p)]).toEqual(["open", false]);
            // Held in this meeting, so not for it to settle.
            expect(heldOver(set, p)?.to ?? DAY).toBe(DAY);
          }
          expect(next).not.toBe(cur ?? "");
        }
      }),
    );
  });
});

describe("a line two proposals compose", () => {
  // Few words, so they repeat: the merge then places a change where a plain word diff of one side would not.
  const word = fc.constantFrom("the", "state", "and", "vote", "secretary", "by", "of", "[[fee]]");
  const change = fc.record({ at: fc.nat(20), kind: fc.constantFrom("swap", "drop", "add"), word });
  type Change = { at: number; kind: string; word: string };
  const apply = (words: string[], c: Change) => {
    const i = c.at % words.length;
    return words.toSpliced(i, c.kind === "add" ? 0 : 1, ...(c.kind === "drop" ? [] : [c.word]));
  };
  /** Composes the two sides where the merge can, and holds each composed line to both texts; how many lines it held. */
  const holds = (adopted: string, sides: string[]): number => {
    const base = [adopted];
    const proposals = new Map(sides.map((line, i): [string, Edit[]] => [["A", "B"][i]!, editsOf(base, [line]) as Edit[]]));
    const composed = mergeEdits(base, [...proposals]).segments.flatMap((s) => (s.kind === "edit" && s.composed ? [s] : []));
    for (const s of composed) {
      const { parts } = composedLine(adopted, s, 0, proposals);
      expect([sideOf(parts, "del"), sideOf(parts, "ins")]).toEqual([s.lines[0], adopted]);
    }
    return composed.length;
  };

  it("reads as the merged line without its strikes and as the adopted one without its additions", () => {
    let held = 0;
    fc.assert(
      fc.property(fc.array(word, { minLength: 6, maxLength: 14 }), change, change, change, (words, shared, a, b) => {
        // A change both make, and one of each one's own: the sides that put the two word diffs at odds share an edit.
        const line = (changes: Change[]) => `${changes.reduce(apply, words).join(" ")}.`;
        held += holds(`${words.join(" ")}.`, [line([shared, a]), line([shared, b])]);
      }),
    );
    expect(held).toBeGreaterThan(0);
  });

  it("does so where a plain word diff of each side would add words twice", () => {
    expect(
      holds("state state and the state and secretary vote.", [
        "state state by secretary state and secretary vote.",
        "state state by secretary state and vote vote.",
      ]),
    ).toBe(1);
  });
});

describe("goes with", () => {
  const STATUSES = [
    { id: "open", label: "Open", applies_to: ["proposal"], default: true },
    { id: "no", label: "Not recommended", applies_to: ["proposal"], decided: true },
  ];
  /** Proposals in groups (by number, 0 for none), some competing, decided against, withdrawn or naming others. */
  const tied: fc.Arbitrary<SetSnapshot> = fc
    .array(
      fc.record({
        group: fc.nat(3),
        rival: fc.option(fc.nat(7), { nil: undefined, freq: 3 }),
        names: fc.array(fc.nat(9), { maxLength: 3 }),
        state: fc.constantFrom("open" as const, "open" as const, "withdrawn" as const),
        status: fc.constantFrom("open", "open", "no"),
      }),
      { minLength: 2, maxLength: 8 },
    )
    .map((rows) => {
      const idOf = (i: number) => String.fromCharCode(65 + i);
      const mates = (i: number) => rows.flatMap((r, j) => (j !== i && r.group > 0 && r.group === rows[i]!.group ? [j] : []));
      const proposals = rows.map((r, i) => {
        const rival = r.rival !== undefined && r.rival < rows.length && r.rival !== i && !mates(i).includes(r.rival) ? [idOf(r.rival)] : [];
        return {
          id: idOf(i),
          state: r.state,
          status: r.status,
          locked: r.status === "no",
          alternatives: rival,
          statusHistory: [],
          considerationHistory: [],
          stateHistory: [],
          edits: {},
          body: [],
          ...(r.names.length && { condition: r.names.map((n) => `#${idOf(n)}`).join(", ") }),
          ...(mates(i).length && { goesWith: mates(i).map(idOf) }),
        } as unknown as SnapProposal;
      });
      return { id: "s", config: { statuses: STATUSES, documents: [] }, documents: [], proposals } as unknown as SetSnapshot;
    });

  it("offers only what makes one allowed group, the same from both ends", () => {
    fc.assert(
      fc.property(tied, (set) => {
        for (const p of set.proposals)
          for (const q of tieChoices(set, p, () => true)) {
            const together = tiedTogether(set, p, q);
            expect(together.length).toBeLessThanOrEqual(MAX_TIED);
            const ids = together.map((x) => x.id);
            expect(ids).toEqual(expect.arrayContaining([p.id, q.id, ...(p.goesWith ?? []), ...(q.goesWith ?? [])]));
            expect(together.flatMap((x) => competingIds(set.proposals, x)).filter((id) => ids.includes(id))).toEqual([]);
            expect(tieChoices(set, q, () => true).map((x) => x.id)).toContain(p.id);
          }
        const grouped = tieGroups(set.proposals).flat();
        expect(new Set(grouped).size).toBe(grouped.length);
      }),
    );
  });

  it("never says a selected proposal is not selected, and adding what can be added leaves nothing more to add", () => {
    fc.assert(
      fc.property(tied, fc.array(fc.nat(7), { maxLength: 4 }), (set, at) => {
        let picked = selectableIds(set, [...new Set(at.flatMap((i) => set.proposals[i]?.id ?? []))]);
        // Each round may bring in others that name more.
        for (let round = 0; round <= set.proposals.length; round++) {
          const missing = unselectedCompanions(set, picked).flatMap((u) => u.missing);
          expect(missing.filter((m) => picked.includes(m.id))).toEqual([]);
          picked = [...new Set([...picked, ...missing.filter((m) => m.selectable).map((m) => m.id)])];
        }
        expect(
          unselectedCompanions(set, picked)
            .flatMap((u) => u.missing)
            .filter((m) => m.selectable),
        ).toEqual([]);
      }),
    );
  });
});

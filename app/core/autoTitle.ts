// The title a change gets until its author types one (SPEC §9): the one generator for every screen and for the Worker. Pure.
import { articlesTouched, citeParts } from "./compute";
import { wordChanges } from "./edit/changes";
import { unitWords } from "./edit/sections";
import { cutText } from "./format";
import { editsOf } from "./merge/difflib";
import { splitlines } from "./merge/merge";
import type { DocDef } from "./snapshot";

/** One document of a change: the text it is written on and the text it makes. */
export type Titled = { structure: DocDef["structure"]; base: string; text: string };

/** `name` is the plank (else the section) alone; `place` is the heading above it too. `whole` items are named by their own heading. */
type Item = { name: string; place: string; what: string; whole?: boolean };

const HEAD = /^(#{2,3}) +(.*)$/;
const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);
const blank = (line: string): boolean => !line.trim();

/** One side of a title: at most five words, without end punctuation. */
const quoted = (text: string): string => {
  const words = wordsOf(text);
  const cut = words.slice(0, 5).join(" ");
  return `“${cut.replace(/[.,;:!?]+$/, "") || cut}${words.length > 5 ? "…" : ""}”`;
};

function itemsOf({ structure, base, text }: Titled): Item[] {
  const lines = splitlines(base);
  const { top, sub } = unitWords(structure);
  const items: Item[] = [];
  for (const [start, end, added] of editsOf(lines, splitlines(text))) {
    const removed = lines.slice(start, end);
    const heads = added.flatMap((l) => HEAD.exec(l) ?? []).length > 0;
    let words = removed;
    let written = added;
    const own = (name: string, what: string) => items.push({ name, place: name, what, whole: true });
    if (!removed.some((l) => HEAD.test(l))) {
      // New headings: each is named by its own, and what stands above the first is an ordinary change.
      let under = 0;
      for (const [i, line] of added.entries()) {
        const m = HEAD.exec(line);
        if (!m || (under && m[1]!.length > under)) continue;
        if (!under) written = added.slice(0, i);
        under = m[1]!.length;
        const level = under === 2 ? top : sub;
        own(m[2]!, `Add ${level}: ${m[2]!}`);
      }
    } else if (!heads) {
      // Headings struck with everything under them; a heading whose text stays is an ordinary change.
      const rest: string[] = [];
      for (let i = start; i < end; i++) {
        const m = HEAD.exec(lines[i]!);
        let next = i + 1;
        while (m && next < lines.length && !((HEAD.exec(lines[next]!)?.[1]!.length ?? 9) <= m[1]!.length)) next++;
        if (m && lines.slice(end, next).every(blank)) {
          own(m[2]!, `Strike ${m[2]!}`);
          i = next - 1;
        } else rest.push(lines[i]!);
      }
      words = rest;
    }
    const changes = wordChanges(words.join("\n"), written.join("\n")).filter((c) => c.before.trim() !== c.after.trim());
    if (!changes.length) continue;
    const touched = articlesTouched(lines, [[start, end, added]])[0];
    if (!touched) continue;
    const art = citeParts(touched).art;
    for (const c of changes) {
      const [was, now] = [c.before.trim(), c.after.trim()];
      items.push({
        name: touched.section || art,
        place: [art, touched.section].filter(Boolean).join(", "),
        what: !was ? `add ${quoted(now)}` : !now ? `strike ${quoted(was)}` : `${quoted(was)} to ${quoted(now)}`,
      });
    }
  }
  return items;
}

/** "3. The Community, 3.9 Libraries: “100%” to “wholly”", "Strike 3.9 Libraries", "Add plank: Museums"; of several changes the first is named and the others counted, "1.5 Smoking: add “Pipes too” and 1 more change"; "" when no wording changes. */
export function autoTitle(docs: readonly Titled[]): string {
  const items = docs.flatMap(itemsOf);
  const [first] = items;
  if (!first) return "";
  const more = items.length > 1 ? ` and ${items.length - 1} more change${items.length > 2 ? "s" : ""}` : "";
  const place = more ? first.name || "The opening text" : first.place;
  const title = first.whole ? first.what : `${place ? `${place}: ` : ""}${first.what}`;
  // A long one is cut before the count, which stays.
  return title.length + more.length > 120 ? `${cutText(title, 119 - more.length)}…${more}` : title + more;
}

/** `title` after the wording moves from `before` to `after`: an automatic one is written again, a typed one is never touched. */
export const retitled = (title: string, before: readonly Titled[], after: readonly Titled[]): string =>
  title === autoTitle(before) ? autoTitle(after) || title : title;

// The contents list of a document, and the cover before it. Both are left out of the text and listed in the review.
import { grouped, type Line } from "./lines";
import { type Kind, markOf } from "./marks";
import { nameLike } from "./rows";

/** Lines `from` to `to` (not included) are the list; `cover` ends where the cover does. `body`: the first heading the list names. */
export type Contents = { from: number; to: number; body: number };

// "Officers ........ 12", "Officers……..12", "Officers_____12"
const LEADERS = /(?:(?:\.\s?){4,}|…[….\s]*[….]|_{4,})\s*(?:\d{1,3}|[ivxlc]{1,6})?$/;
// dnc prints the leaders between the article and its name, after the page number.
const LEADERS_INSIDE = /^\d{1,3}\s.*(?:\.\s?){4,}/;
const PAGE_NUMBER = /\s\d{1,3}$/;
const CAPTION = /(contents|index|page)$/;
/** No entry is longer. Without a limit, a hostile line of a million dots would keep these patterns busy for hours. */
const LONGEST = 400;
/** The list is this much shorter than the text it lists. */
const LIST_SHARE = 0.25;
/** So many runs, and so many places for each entry, are looked at. No real file comes near; a hostile one would take minutes. */
const MOST_RUNS = 300;
const MOST_PLACES = 1000;

/** An entry without its leaders and page number, in front or behind. */
const entryText = (text: string): string =>
  text
    .slice(0, LONGEST)
    .replace(LEADERS, "")
    .replace(/^\d{1,3}\s+(?=[A-Z])/, "")
    .replace(/\s*(?:\.\s?){4,}\s*/, " ")
    .replace(PAGE_NUMBER, "")
    .trim();

const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** The same name, where one of the two may go on in the next line. */
const sameName = (a: string, b: string): boolean => a.length > 2 && b.length > 2 && (a.startsWith(b) || b.startsWith(a));

const hasLeaders = (text: string): boolean =>
  text.length <= LONGEST && /\p{L}/u.test(text) && (LEADERS.test(text) || LEADERS_INSIDE.test(text));

type Entry = { at: number; kind: Kind; n: number; name: string };

/** Every numbered line, read as an entry of a list and as a heading alike. Sections count only where they are the top level. */
function entriesOf(lines: Line[]): Entry[] {
  const all = lines.flatMap((l, at) => {
    const text = entryText(l.text);
    const mark = markOf(text);
    return mark ? [{ at, kind: mark.kind, n: mark.nums[0]!.n, name: nameOf(lines, at, text.slice(mark.end)) }] : [];
  });
  const over = all.some((e) => ["article", "rule", "bylaw", "chapter"].includes(e.kind));
  return all.filter((e) => e.kind !== "decimal" && e.kind !== "letter" && !(over && e.kind === "section"));
}
/** The heading's name, which may stand on the line after "ARTICLE ONE". */
const nameOf = (lines: Line[], at: number, rest: string): string => plain(rest || entryText(lines[at + 1]?.text ?? ""));

/** Runs of one kind counting up from 1 with nothing of that kind between. */
function runs(entries: Entry[]): Entry[][] {
  const found: Entry[][] = [];
  const open = new Map<Kind, Entry[]>();
  for (const e of entries) {
    const run = open.get(e.kind);
    if (run && e.n === run.at(-1)!.n + 1) run.push(e);
    else if (e.n === 1) {
      const started = [e];
      open.set(e.kind, started);
      found.push(started);
    } else open.delete(e.kind);
  }
  return found.filter((run) => run.length > 2);
}

const placeOf = (e: Entry): string => `${e.kind} ${e.n}`;

/** Where the run's headings stand later, in order, or null when the run is not a list of them. */
function listed(run: Entry[], places: Map<string, Entry[]>, lines: Line[]): { body: number; end: number } | null {
  const last = run.at(-1)!.at;
  let after = last;
  const matches: number[] = [];
  for (const e of run) {
    const same = places.get(placeOf(e))!;
    const from = same.findIndex((o) => o.at > after);
    const match = from < 0 ? undefined : same.slice(from, from + MOST_PLACES).find((o) => sameName(o.name, e.name));
    if (!match) continue;
    after = match.at;
    matches.push(match.at);
  }
  // A renamed article or two in an old list does not make it text.
  if (matches.length < run.length * 0.6) return null;
  const size = last - run[0]!.at;
  // "1. Purpose", "2. Members" may head the rules of each committee. Only in a list do they follow one another line by line.
  const paged = run.filter((e) => hasLeaders(lines[e.at]!.text) || PAGE_NUMBER.test(lines[e.at]!.text)).length;
  if (["number", "section"].includes(run[0]!.kind) && paged < run.length / 2 && size > run.length * 1.5) return null;
  return size < (after - matches[0]!) * LIST_SHARE ? { body: matches[0]!, end: after } : null;
}

/** A list whose entries are not numbered like the headings: several lines with leaders, close together, before the first heading. */
function leaderList(lines: Line[], first: number): Contents | null {
  const at = lines.flatMap((l, i) => (i < first && hasLeaders(l.text) ? [i] : []));
  const close = at.filter((i, k) => k === 0 || i - at[k - 1]! <= 4);
  return close.length > 4 ? { from: close[0]!, to: close.at(-1)! + 1, body: first } : null;
}

/** Takes in the entries after the last numbered one, and the caption above the first. */
function grown(lines: Line[], list: Contents): Contents {
  const later = new Set(
    lines
      .slice(list.body)
      .map((l) => plain(l.text))
      .filter((t) => t.length > 5),
  );
  const isEntry = (i: number, last: Line) => {
    const { page, text } = lines[i]!;
    // The title on the next page may be a name the text has again later.
    return hasLeaders(text) || PAGE_NUMBER.test(text) || (page === last.page && nameLike(text) && later.has(plain(entryText(text))));
  };
  let { from, to } = list;
  // An entry wraps over up to three lines, and only the last of them has the page number.
  for (let i = to; i < Math.min(to + 4, list.body); i++) if (isEntry(i, lines[to - 1]!)) to = i + 1;
  // The page's own number, where the list ends in the middle of the page.
  if (to < list.body && lines[to]!.page === lines[to - 1]!.page && /^[ivxlc\d]+$/.test(lines[to]!.text)) to++;
  const caption = lines.findLastIndex((l, i) => i < from && i >= from - 6 && l.text.length < 60 && CAPTION.test(plain(l.text)));
  if (caption >= 0) from = caption;
  return { from, to, body: list.body };
}

/** The contents lists of the file. `first`: where the first heading would stand if there were none. */
export function contentsOf(lines: Line[], first: number): Contents[] {
  const entries = entriesOf(lines);
  const lists: Contents[] = [];
  const places = grouped(entries, placeOf);
  for (const run of runs(entries).slice(0, MOST_RUNS)) {
    const found = listed(run, places, lines);
    if (!found) continue;
    const before = lists.at(-1);
    // Two documents' lists on one page are one list: no heading stands between them.
    if (before && run[0]!.at < before.body) before.to = Math.max(before.to, run.at(-1)!.at + 1);
    else lists.push({ from: run[0]!.at, to: run.at(-1)!.at + 1, body: found.body });
  }
  const byLeaders = lists.length ? null : leaderList(lines, first);
  return (byLeaders ? [byLeaders] : lists).map((list) => grown(lines, list));
}

// What a line says it is numbered: "ARTICLE ONE", "Section 2.10:", "19.", "A." (detect.ts decides whether it is a heading).

type Style = "roman" | "arabic" | "word" | "letter" | "decimal";
/** One way to read a number. "C" is the letter after B and the roman hundred: the run it stands in decides. */
export type Num = { style: Style; n: number; major?: number };
export type Kind = "article" | "rule" | "bylaw" | "chapter" | "title" | "part" | "section" | "number" | "decimal" | "letter" | Addendum;
type Addendum = "addendum" | "appendix" | "exhibit" | "schedule" | "annex";
/** `word` and `label` are as written ("ARTICLE", "IV"); `end` is where the number and its punctuation end in the line's text. */
export type Mark = { kind: Kind; word: string; label: string; nums: Num[]; end: number };

const ADDENDA = ["addendum", "appendix", "exhibit", "schedule", "annex"];
export const isAddendum = (kind: Kind): kind is Addendum => ADDENDA.includes(kind);

const NUMBER_WORDS =
  "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(
    " ",
  );
const ROMAN: Array<[string, number]> = [
  ["C", 100],
  ["XC", 90],
  ["L", 50],
  ["XL", 40],
  ["X", 10],
  ["IX", 9],
  ["V", 5],
  ["IV", 4],
  ["I", 1],
];

function toRoman(n: number): string {
  let left = n;
  let out = "";
  for (const [letters, value] of ROMAN)
    while (left >= value) {
      out += letters;
      left -= value;
    }
  return out;
}

function fromRoman(text: string): number {
  let at = 0;
  let n = 0;
  for (const [letters, value] of ROMAN)
    while (text.startsWith(letters, at)) {
      n += value;
      at += letters.length;
    }
  return at === text.length && toRoman(n) === text ? n : 0;
}

export const numbered = (mark: Mark, n: number): Num | undefined => mark.nums.find((num) => num.n === n);

/** A number written the way `like` is, for naming one that is missing. */
function written(num: Num): string {
  if (num.style === "roman") return toRoman(num.n);
  if (num.style === "word") return (NUMBER_WORDS[num.n - 1] ?? String(num.n)).toUpperCase();
  if (num.style === "letter") return String.fromCharCode(64 + num.n);
  return num.major === undefined ? String(num.n) : `${num.major}.${num.n}`;
}

function read(label: string, letters: boolean): Num[] {
  const decimal = /^(\d+)\.(\d+)$/.exec(label);
  if (decimal) return [{ style: "decimal", major: Number(decimal[1]), n: Number(decimal[2]) }];
  if (/^\d+$/.test(label)) return [{ style: "arabic", n: Number(label) }];
  const nums: Num[] = [];
  const roman = fromRoman(label);
  if (roman) nums.push({ style: "roman", n: roman });
  const word = NUMBER_WORDS.indexOf(label.toLowerCase()) + 1;
  if (word) nums.push({ style: "word", n: word });
  if (letters && /^[A-Z]$/.test(label)) nums.push({ style: "letter", n: label.charCodeAt(0) - 64 });
  return nums;
}

// In capitals or capitalised, never "article": a sentence that names one is not a heading.
const WORD =
  /^(ARTICLE|RULE|BY-?LAW|CHAPTER|TITLE|PART|SECTION|ADDENDUM|APPENDIX|EXHIBIT|SCHEDULE|ANNEX|Article|Rule|By-?[Ll]aw|Chapter|Title|Part|Section|Addendum|Appendix|Exhibit|Schedule|Annex)\s+/;
// The number, a note some bylaws put against it ("5[new]"), and its punctuation.
const NUMBER = /^(\d{1,3}(?:\.\d{1,3})?|[A-Za-z]+)(?:\[[^\]]{1,20}\])?((?:\s*[.:–—-])*)(?=\s|$)\s*/;
// What may follow: nothing, or a name. Lowercase, a comma or a bracket is a sentence citing the article.
const AFTER_POINT = /^($|[^a-z,;)])/;
const AFTER_SPACE = /^($|[A-Z“"])/;
const BARE = /^(?:(\d{1,3})\.|(\d{1,3}\.\d{1,3})[.:]?|([A-Z])\.)(?=\s|$)\s*/;

/** How the line is numbered, or null. */
export function markOf(text: string): Mark | null {
  const word = WORD.exec(text);
  if (word) {
    const kind = word[1]!.toLowerCase().replace("-", "") as Kind;
    const found = NUMBER.exec(text.slice(word[0].length));
    const nums = found ? read(found[1]!, isAddendum(kind)) : [];
    if (!found || !nums.length) return null;
    const end = word[0].length + found[0].length;
    const after = found[2] ? AFTER_POINT : AFTER_SPACE;
    return after.test(text.slice(end)) ? { kind, word: word[1]!, label: found[1]!, nums, end } : null;
  }
  const bare = BARE.exec(text);
  if (!bare || !AFTER_POINT.test(text.slice(bare[0].length))) return null;
  const [all, number, decimal, letter] = bare;
  const label = (number ?? decimal ?? letter)!;
  return { kind: number ? "number" : decimal ? "decimal" : "letter", word: "", label, nums: read(label, true), end: all.length };
}

/** "Article IV", "“A.”": how a note names a heading. */
export const named = (mark: Mark, num?: Num): string => {
  const label = num ? written(num) : mark.label;
  return mark.word ? `${mark.word} ${label}` : mark.kind === "decimal" ? label : `${label}.`;
};

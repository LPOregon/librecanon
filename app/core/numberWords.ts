// Numbers a heading may spell out, 1 to 99: "ARTICLE ONE", "Article Twenty-One".
const SMALL =
  "One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen".split(" ");
const TENS = "Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split(" ");

/** "Twenty-One", or "" where there is no such word. */
export function numberWord(n: number): string {
  if (n < 20) return SMALL[n - 1] ?? "";
  const ten = TENS[Math.floor(n / 10) - 2];
  return !ten ? "" : n % 10 ? `${ten}-${SMALL[(n % 10) - 1]}` : ten;
}

const VALUES = new Map(Array.from({ length: 99 }, (_, i) => [numberWord(i + 1).toUpperCase(), i + 1]));
/** The number a word stands for, or 0. */
export const wordNumber = (word: string): number => VALUES.get(word.toUpperCase()) ?? 0;

// The longest first, so that "Six" is not read out of "Sixteen".
const either = (words: string[]): string => [...words, ...words.map((w) => w.toUpperCase())].sort((a, b) => b.length - a.length).join("|");
const DIGITS = SMALL.slice(0, 9);
/**
 * The source of a pattern for one: capitalised or in capitals, since "one" in a sentence is no heading's number. "One Hundred" is past
 * what is read here, not One.
 */
export const SPELLED = `(?:(?:${either(TENS)})(?:-(?:${either(DIGITS)}|${DIGITS.join("|").toLowerCase()}))?|${either(SMALL)})(?![A-Za-z]|[ -](?:[Hh]undred|HUNDRED|[Tt]housand|THOUSAND)\\b)`;
/** The source of a pattern for the words that count with a number as a word after them: "The Ten Principles" is a name. */
export const COUNTED = `(?:${either(["Article", "Rule", "Bylaw", "By-Law", "By-law", "Chapter", "Title", "Part", "Plank", "Section", "Sec."]).replaceAll(".", "\\.")})`;

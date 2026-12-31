import { diffWordsWithSpace, type ChangeObject } from "diff";

// The library splits "Vice-Chair" at the hyphen, "5.3" at its full stop and "3,500" at its comma. A letter it counts as part of a word
// stands in for each mark inside one, then is put back.
const INSIDE: readonly (readonly [mark: string, at: RegExp])[] = [
  ["-", /(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu],
  [".", /(?<=\p{N})\.(?=\p{N})/gu],
  [",", /(?<=\p{N}),(?=\p{N})/gu],
];

/** Word diff in which a hyphenated word or a number is one word. With a timeout, undefined when it runs out. */
export function wordDiff(before: string, after: string): ChangeObject<string>[];
export function wordDiff(before: string, after: string, options: { timeout: number }): ChangeObject<string>[] | undefined;
export function wordDiff(before: string, after: string, options?: { timeout: number }): ChangeObject<string>[] | undefined {
  // Letters neither text holds: a repeated one would match across a real one beside the stand-in.
  const taken = before + after;
  let code = 0x1eff;
  const stands = INSIDE.map(([mark, at]) => {
    while (taken.includes(String.fromCodePoint(code))) code--;
    return { mark, at, stand: String.fromCodePoint(code--) };
  });
  const swap = (text: string) => stands.reduce((t, x) => t.replace(x.at, x.stand), text);
  const [a, b] = [swap(before), swap(after)];
  const parts = options ? diffWordsWithSpace(a, b, options) : diffWordsWithSpace(a, b);
  return parts?.map((p) => ({ ...p, value: stands.reduce((t, x) => t.replaceAll(x.stand, x.mark), p.value) }));
}

import { diffWordsWithSpace, type ChangeObject } from "diff";

// The library splits "Vice-Chair" at the hyphen. A letter it counts as part of a word stands in for a hyphen inside one, then is put back.
const INSIDE = /(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu;

/** Word diff in which a hyphenated word is one word. With a timeout, undefined when it runs out. */
export function wordDiff(before: string, after: string): ChangeObject<string>[];
export function wordDiff(before: string, after: string, options: { timeout: number }): ChangeObject<string>[] | undefined;
export function wordDiff(before: string, after: string, options?: { timeout: number }): ChangeObject<string>[] | undefined {
  let stand = "\u1EFF";
  while (before.includes(stand) || after.includes(stand)) stand += "\u1EFF";
  const swap = (text: string) => text.replace(INSIDE, stand);
  const [a, b] = [swap(before), swap(after)];
  const parts = options ? diffWordsWithSpace(a, b, options) : diffWordsWithSpace(a, b);
  return parts?.map((p) => ({ ...p, value: p.value.replaceAll(stand, "-") }));
}

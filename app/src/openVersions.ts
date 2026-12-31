// Which stacks of competing versions are open in the text, by the passage drawn: kept while the tab lives, as the Proposals list's view is.
// In memory only, so nothing of it is stored.
import { atom } from "nanostores";

export const openVersions = atom<Readonly<Record<string, ReadonlySet<string>>>>({});

export function toggleVersions(passage: string, stack: string): void {
  const next = new Set(openVersions.get()[passage]);
  if (!next.delete(stack)) next.add(stack);
  openVersions.set({ ...openVersions.get(), [passage]: next });
}

// Which document an item is in, for lists that show one document's page but hold every document's proposals (SPEC §9). Pure.

/** The titles without the words they all start with: "Larkspur Court Bylaws" and "… House Rules" read "Bylaws" and "House Rules". */
function shortTitles(titles: readonly string[]): string[] {
  const words = titles.map((t) => t.split(" "));
  let n = 0;
  while (words.every((w) => w.length > n + 1 && w[n] === words[0]![n])) n++;
  if (/^[a-z]/.test(words[0]![n - 1] ?? "")) n = 0; // "Rules of Order" and "Rules of Conduct" keep their whole names
  return words.map((w) => w.slice(n).join(" "));
}

/** The short titles of the documents `edits` changes, when none of them is the one shown; else undefined. */
export function otherDocument(
  documents: readonly { id: string; title: string }[],
  edits: Readonly<Record<string, readonly unknown[] | undefined>>,
  shown: string,
): string | undefined {
  if (documents.length < 2 || edits[shown]?.length) return undefined;
  const short = shortTitles(documents.map((d) => d.title));
  return documents.flatMap((d, i) => (edits[d.id]?.length ? [short[i]!] : [])).join(", ") || undefined;
}

/** What the reader's text is called in the menu and wherever a page links to it (SPEC §8): the only document's own kind, else "Text". */
export const textLabel = (documents: readonly { kind?: string | undefined }[]): string =>
  (documents.length === 1 && documents[0]!.kind) || "Text";

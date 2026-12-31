// Which document an item is in, for lists that show one document's page but hold every document's proposals (SPEC §9). Pure.
import { citeParts, shortCite, type Touched } from "./compute";

/** The titles without the words they all start with: "Larkspur Court Bylaws" and "… House Rules" read "Bylaws" and "House Rules". */
function shortTitles(titles: readonly string[]): string[] {
  if (titles.length < 2) return [...titles]; // the loop below would never end on none
  const words = titles.map((t) => t.split(" "));
  let n = 0;
  while (words.every((w) => w.length > n + 1 && w[n] === words[0]![n])) n++;
  if (/^[a-z]/.test(words[0]![n - 1] ?? "")) n = 0; // "Rules of Order" and "Rules of Conduct" keep their whole names
  return words.map((w) => w.slice(n).join(" "));
}

/** A proposal's changes by document. Where it no longer applies its merged edits are empty, so what it was written as stands in. */
export function changesIn(p: {
  edits: Readonly<Record<string, readonly unknown[]>>;
  behind?:
    | {
        written?: Readonly<Record<string, { edits: readonly unknown[] }>>;
        included?: Readonly<Record<string, { edits: readonly unknown[] }>>;
      }
    | undefined;
}): Record<string, readonly unknown[]> {
  const read = Object.entries({ ...p.behind?.included, ...p.behind?.written }).filter(([d]) => !p.edits[d]?.length);
  return { ...p.edits, ...Object.fromEntries(read.map(([d, r]) => [d, r.edits])) };
}

/** Each document's short title, for a switch between them. */
export const shortTitleOf = (documents: readonly { id: string; title: string }[]): ReadonlyMap<string, string> => {
  const short = shortTitles(documents.map((d) => d.title));
  return new Map(documents.map((d, i) => [d.id, documents.length > 1 ? short[i]! : d.title]));
};

/**
 * The places a proposal changes, as one reference line. In a set of several documents, one after the first is named before its places, and
 * a number that says it all follows the name: "Art. II §4; House Rules 1.2".
 */
export function placesLine(
  documents: readonly { id: string; title: string }[],
  changed: readonly { docId: string; touched: readonly Touched[] }[],
): string {
  const short = shortTitleOf(documents);
  return changed
    .flatMap(({ docId, touched }) => {
      const named = documents.findIndex((d) => d.id === docId) > 0;
      const cites = touched
        .map((t) => {
          const { unit, num } = citeParts(t);
          return named && num?.includes(".") && unit !== "Section" ? num : shortCite(t);
        })
        .filter(Boolean);
      return cites.length ? [(named ? `${short.get(docId)} ` : "") + cites.join("; ")] : [];
    })
    .join("; ");
}

/** The short titles of the documents `edits` changes, when none of them is the one shown; else undefined.
 *  One that changes nothing any more (the adopted text moved under it) is still about the documents it was written on. */
export function otherDocument(
  documents: readonly { id: string; title: string }[],
  edits: Readonly<Record<string, readonly unknown[] | undefined>>,
  shown: string,
): string | undefined {
  const changes = documents.some((d) => edits[d.id]?.length);
  const about = (id: string) => (changes ? !!edits[id]?.length : edits[id] !== undefined);
  if (documents.length < 2 || about(shown)) return undefined;
  const short = shortTitles(documents.map((d) => d.title));
  return documents.flatMap((d, i) => (about(d.id) ? [short[i]!] : [])).join(", ") || undefined;
}

/** What the reader's text is called in the menu and wherever a page links to it (SPEC §8): the only document's own kind, else "Text". */
export const textLabel = (documents: readonly { kind?: string | undefined }[]): string =>
  (documents.length === 1 && documents[0]!.kind) || "Text";

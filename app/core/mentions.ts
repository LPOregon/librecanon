// A mention is text in a comment body (SPEC §9): `@` + a roster name, or `@chair`; nothing is stored for it. Pure.
export type Person = { name: string; role: string };

const CHAIR = "chair";
const WORD = /^[\p{L}\p{M}\p{N}_]/u;

const startsMention = (text: string, at: number): boolean => at === 0 || /\s/.test(text[at - 1]!);

/** `name` stands whole at `from`: nothing word-like carries it on. */
const standsAt = (body: string, from: number, name: string): boolean =>
  body.startsWith(name, from) && !WORD.test(body.slice(from + name.length, from + name.length + 2));

/** Names in `body` after an `@`, longest match first; "chair" for `@chair`. Case-sensitive on names. */
export function mentionsIn(body: string, people: readonly Pick<Person, "name">[]): string[] {
  const names = [CHAIR, ...people.map((p) => p.name)].filter(Boolean).sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  for (let at = body.indexOf("@"); at !== -1; at = body.indexOf("@", at + 1)) {
    const name = startsMention(body, at) ? names.find((n) => standsAt(body, at + 1, n)) : undefined;
    if (name) found.add(name);
  }
  return [...found];
}

/** True when `body` names this reader: `@` + their name, or `@chair` and they are the chair. `people` tells "@Ann Lee" from "@Ann". */
export function namesReader(body: string, who: { name: string; role: string | undefined }, people: readonly { name: string }[]): boolean {
  // `@chair` is the role, even for someone whose roster name is "chair".
  const names = mentionsIn(body, [who, ...people]);
  return names.some((n) => (n === CHAIR ? who.role === CHAIR : n === who.name));
}

/** The partial name being typed at the caret (`@Wr` → "Wr"), or null; the `@` must start the text or follow white space. */
export function mentionQuery(text: string, caret: number): { from: number; query: string } | null {
  const from = text.slice(0, caret).lastIndexOf("@");
  if (from === -1 || !startsMention(text, from)) return null;
  // Names hold spaces, so the query may too: the offer closes when no name starts with it.
  const query = text.slice(from + 1, caret);
  return /^\s|\n/.test(query) ? null : { from, query };
}

/** `text` with the query replaced by `@name ` and the new caret. */
export function pickMention(text: string, at: { from: number; query: string }, name: string): { text: string; caret: number } {
  const head = `${text.slice(0, at.from)}@${name} `;
  return { text: head + text.slice(at.from + 1 + at.query.length).replace(/^ /, ""), caret: head.length };
}

/** What a saved comment that names people says, or null when it names nobody but its author. */
export function mentionToast(names: readonly string[], self: string | undefined): string | null {
  const who = names.filter((n) => n !== self || n === CHAIR).map((n) => (n === CHAIR ? "the chair" : n));
  if (!who.length) return null;
  const list = who.length === 1 ? who[0]! : `${who.slice(0, -1).join(", ")} and ${who.at(-1)}`;
  return `${list[0]!.toUpperCase()}${list.slice(1)} will find this under Waiting for you the next time they open the document.`;
}

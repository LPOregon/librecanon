// The unsent wording this browser holds for one set, one entry per passage or proposal, each with the screen it was typed on (SPEC §9, §20).
import { ownedDraftPrefix, staleDrafts, unsentDraftAt } from "./edit/draft";
import { headingContext } from "./redline";
import { docTitle } from "./report";
import type { Route } from "./route";
import type { SetSnapshot } from "./snapshot";
import { splitlines } from "./merge/merge";

export type Unsent = { key: string; label: string; route: Route };

export function unsentList(set: SetSnapshot, keys: string[], owner: string | undefined): Unsent[] {
  const mine = ownedDraftPrefix(owner);
  if (mine === null) return [];
  const prefix = `${mine}${set.id}/`;
  const stale = new Set(staleDrafts(set, keys, owner).map((s) => s.key));
  const found = new Map<string, Unsent>();
  const add = (key: string, label: string, route: Route) => found.set(key, { key, label, route });
  for (const key of keys.filter((k) => k.startsWith(prefix))) {
    const [doc = "", target = "", mode, span = ""] = key.slice(prefix.length).split("/");
    const id = target.replace(/-r\d+$/, "");
    const p = set.proposals.find((x) => x.id === id);
    const where = set.documents.length > 1 ? `${docTitle(set, doc)}, ` : "";
    if (target.startsWith("~")) add(target, "a comment on an idea", { kind: "idea", set: set.id, ideaId: target.slice(1) });
    else if (p && mode !== "suggest") add(`p${id}`, `#${id} ${p.title}`, { kind: "proposal", set: set.id, id });
    else if (stale.has(key))
      add(`old ${doc} ${target} ${span}`, `${where}wording typed on an earlier version`, { kind: "text", set: set.id, doc });
    else {
      const at = unsentDraftAt(set, [key], owner);
      const base = set.documents.find((d) => d.id === doc)?.base.text;
      if (!at || base === undefined) continue;
      const heading = headingContext(splitlines(base), at.line, true).at(-1)?.replace(/^#+ /, "");
      add(`at ${doc} ${at.start}-${at.end}`, `${where}${heading ?? "the opening text"}`, { kind: "text", set: set.id, doc, line: at.line });
    }
  }
  return [...found.values()];
}

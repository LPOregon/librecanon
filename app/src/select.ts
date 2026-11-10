import type { Proposal } from "./snapshot";

export type Selection = { ids: string[]; order?: [string, string]; blanks: Record<string, Record<string, string>>; present?: boolean };

export type Route =
  | { kind: "picker" }
  | { kind: "set"; set: string }
  | { kind: "combine"; set: string; sel: Selection }
  | { kind: "proposal"; set: string; id: string }
  | { kind: "text"; set: string; doc?: string }
  | { kind: "admin"; set: string };

// SPEC.md §5 strict reading: closed without merge is withdrawn, except
// `cycle-closed` (past cycle's view) and merged PRs (folded amendments,
// certified packages — never withdrawn). Overrides the status label for
// display and selection.
export function isWithdrawn(p: Proposal): boolean {
  return p.state === "closed" && !p.merged && !p.labels.includes("cycle-closed");
}

/** Proposals list filter: withdrawn appears only under Withdrawn. */
export function visibleProposals(proposals: Proposal[], filter: string): Proposal[] {
  if (filter === "all") return proposals.filter((p) => !isWithdrawn(p));
  if (filter === "withdrawn") return proposals.filter(isWithdrawn);
  return proposals.filter((p) => p.status === filter && !isWithdrawn(p));
}

/** Combine selection: withdrawn cannot be selected; the caller notices `dropped`. */
export function dropWithdrawn(
  byId: Map<string, Proposal>,
  ids: string[],
): { ids: string[]; dropped: string[] } {
  const dropped = ids.filter((id) => {
    const p = byId.get(id);
    return p !== undefined && isWithdrawn(p);
  });
  return { ids: ids.filter((id) => !dropped.includes(id)), dropped };
}
// SPEC.md §6: a selected child pulls in its ancestors; an ancestor selected
// alongside its own descendant is redundant, so only the child stays.
export function closeSelection(byId: Map<string, Proposal>, ids: string[]): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const emitWithAncestors = (id: string) => {
    const chain: string[] = [];
    let cur: string | undefined = id;
    while (cur && !seen.has(cur)) {
      chain.unshift(cur);
      cur = byId.get(cur)?.parentId;
    }
    for (const c of chain) {
      seen.add(c);
      ordered.push(c);
    }
  };
  for (const id of ids) emitWithAncestors(id);
  const explicit = new Set(ids);
  const isAncestorOfAnother = (id: string) =>
    ordered.some((other) => {
      let cur = byId.get(other)?.parentId;
      while (cur) {
        if (cur === id) return true;
        cur = byId.get(cur)?.parentId;
      }
      return false;
    });
  // Pulled-in ancestors stay ("included via #x"); only an explicitly selected
  // ancestor redundant with its own selected descendant drops out.
  return ordered.filter((id) => !explicit.has(id) || !isAncestorOfAnother(id));
}

function parseQuery(q: string): Selection {
  const sel: Selection = { ids: [], blanks: {} };
  if (!q) return sel;
  for (const part of q.split("&")) {
    const eq = part.indexOf("=");
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = decodeURIComponent(eq < 0 ? "" : part.slice(eq + 1));
    if (key === "sel") {
      sel.ids = value ? value.split(",") : [];
    } else if (key === "order") {
      const gt = value.indexOf(">");
      if (gt >= 0) sel.order = [value.slice(0, gt), value.slice(gt + 1)];
    } else if (key === "present") {
      if (value === "1") sel.present = true;
    } else if (key.startsWith("blank.")) {
      // blank.<pid>.<name>=<value>; pids contain dots, so the name is the last segment.
      const rest = key.slice("blank.".length).split(".");
      const name = rest.pop()!;
      const pid = rest.join(".");
      (sel.blanks[pid] ??= {})[name] = value;
    }
  }
  return sel;
}

export function parseHash(hash: string): Route {
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  const qi = h.indexOf("?");
  const path = (qi < 0 ? h : h.slice(0, qi)).split("/").filter((s) => s !== "");
  const query = qi < 0 ? "" : h.slice(qi + 1);
  if (path.length === 0) return { kind: "picker" };
  const set = path[0] as string;
  const page = path[1];
  const arg = path[2];
  if (page === "combine") return { kind: "combine", set, sel: parseQuery(query) };
  if (page === "p" && arg !== undefined) return { kind: "proposal", set, id: arg };
  if (page === "text") return arg === undefined ? { kind: "text", set } : { kind: "text", set, doc: arg };
  if (page === "admin") return { kind: "admin", set };
  return { kind: "set", set };
}

export function hashFor(route: Route): string {
  if (route.kind === "picker") return "#/";
  if (route.kind === "set") return `#/${route.set}`;
  if (route.kind === "proposal") return `#/${route.set}/p/${route.id}`;
  if (route.kind === "text") return route.doc === undefined ? `#/${route.set}/text` : `#/${route.set}/text/${route.doc}`;
  if (route.kind === "admin") return `#/${route.set}/admin`;
  const parts = [`sel=${route.sel.ids.join(",")}`];
  if (route.sel.order) parts.push(`order=${route.sel.order[0]}>${route.sel.order[1]}`);
  for (const [pid, names] of Object.entries(route.sel.blanks)) {
    for (const [name, value] of Object.entries(names)) {
      parts.push(`blank.${pid}.${name}=${encodeURIComponent(value)}`);
    }
  }
  if (route.sel.present) parts.push("present=1");
  return `#/${route.set}/combine?${parts.join("&")}`;
}

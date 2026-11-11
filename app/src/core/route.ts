// Route helpers: hash <-> Route mapping plus join-route detection.
// Framework-neutral (step 1 of the Svelte migration): screens import this,
// never React.
import type { Selection } from "./select";

export type Route =
  | { kind: "picker" }
  | { kind: "set"; set: string }
  | { kind: "combine"; set: string; sel: Selection }
  | { kind: "proposal"; set: string; id: string }
  | { kind: "text"; set: string; doc?: string }
  | { kind: "admin"; set: string };

/** Malformed % sequences (e.g. a crafted `#/...?sel=%` link) stall the
 *  hashchange handler with a URIError; fail closed to an empty value. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
}

function parseQuery(q: string): Selection {
  const sel: Selection = { ids: [], blanks: {} };
  if (!q) return sel;
  for (const part of q.split("&")) {
    const eq = part.indexOf("=");
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = safeDecode(eq < 0 ? "" : part.slice(eq + 1));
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

/** `#/join` (single set) or `#/<set>/join`; null when this hash is not a join route. */
export function joinSet(hash: string, sets: { id: string }[]): string | null {
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  const segs = h.split("/").filter((s) => s !== "");
  if (segs.length === 1 && segs[0] === "join") return sets[0]?.id ?? null;
  if (segs.length === 2 && segs[1] === "join" && sets.some((s) => s.id === segs[0])) return segs[0] as string;
  return null;
}

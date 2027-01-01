// Route helpers: hash <-> Route mapping.
// Framework-neutral: no Svelte or CSS imports.
import { PROPOSAL_ID } from "./ids";
import type { ActivitySection } from "./proposalActivity";
import { IDEA_ID } from "./passageIdeas";
import { LINK_PLACE } from "./passageLink";
import type { Selection } from "./select";

export type PassageAnchor = { doc: string; line: number };

export type Route =
  | { kind: "picker" }
  | { kind: "set"; set: string; sel?: Selection; filter?: "pending" }
  /** `glance`: a selection that lives in this URL only (a proposal page's "Read in context" link), so it is not remembered for the other tabs. */
  | { kind: "combine"; set: string; sel: Selection; passage?: PassageAnchor; glance?: true }
  | { kind: "idea"; set: string; ideaId: string }
  | { kind: "proposal"; set: string; id: string; activity?: ActivitySection | "explanation" }
  /** `at`: the words of the heading a copied link was made to (core/passageLink), compared with the record and never shown. */
  | { kind: "text"; set: string; doc?: string; line?: number; at?: string; view?: "adopted"; note?: string }
  /** What the latest import of a document changed (SPEC §19). */
  | { kind: "changes"; set: string; doc: string }
  | { kind: "admin"; set: string }
  /** Who holds a role in the set (SPEC §8 People): the reduced roster, for anyone with a role there. */
  | { kind: "people"; set: string }
  | { kind: "reports"; set: string; illustration?: Selection; edition?: string; complete?: boolean; compare?: [string, string] }
  /** Instance settings, import and backup, before any set exists. The id `admin` is reserved (setConfig) because of it. */
  | { kind: "instance" }
  /** Set up a set from a PDF (SPEC §15), before that set exists: under `admin` for the same reason. */
  | { kind: "setup" };

/** Which screen a route shows: a change of selection, document, line or section stays on it. Each edition or comparison is its own screen. */
export function screenOf(r: Route): string {
  const item =
    r.kind === "proposal"
      ? r.id
      : r.kind === "changes"
        ? r.doc
        : r.kind === "idea"
          ? r.ideaId
          : r.kind === "reports"
            ? (r.compare?.join("/") ?? r.edition ?? "")
            : "";
  return `${r.kind}/${"set" in r ? r.set : ""}/${item}`;
}

/** A route that names its own landing place: that screen moves focus there itself, so its heading must not take it first. */
export function landsItself(r: Route): boolean {
  return (
    (r.kind === "proposal" && r.activity !== undefined) ||
    (r.kind === "text" && (r.line !== undefined || r.note !== undefined)) ||
    (r.kind === "combine" && r.passage !== undefined) ||
    (r.kind === "reports" && (r.edition !== undefined || r.compare !== undefined))
  );
}

/** Malformed % sequences (e.g. a crafted `#/...?sel=%` link) stall the
 *  hashchange handler with a URIError; fail closed to an empty value. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return "";
  }
}

const RESERVED_BLANK_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function parseQuery(q: string): Selection {
  const sel: Selection = { ids: [], blanks: Object.create(null) };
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
      if (!pid || !name || rest.some((component) => !component) || RESERVED_BLANK_KEYS.has(pid) || RESERVED_BLANK_KEYS.has(name)) continue;
      (sel.blanks[pid] ??= Object.create(null))[name] = value;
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
  if (path.length === 1 && path[0] === "admin") return { kind: "instance" };
  if (path.length === 2 && path[0] === "admin" && path[1] === "setup") return { kind: "setup" };
  const set = path[0] as string;
  const page = path[1];
  const arg = path[2];
  if (page === "combine") {
    const at = /^([a-z0-9][a-z0-9-]*):(\d{1,9})$/.exec(new URLSearchParams(query).get("passage") ?? "");
    return {
      kind: "combine",
      set,
      sel: parseQuery(query),
      ...(at && { passage: { doc: at[1]!, line: Number(at[2]) } }),
      ...(new URLSearchParams(query).get("glance") === "1" && { glance: true as const }),
    };
  }
  if (page === "idea" && arg !== undefined && IDEA_ID.test(arg) && path.length === 3) return { kind: "idea", set, ideaId: arg };
  if (page === "p" && arg !== undefined) {
    const activity = new URLSearchParams(query).get("activity");
    return {
      kind: "proposal",
      set,
      id: arg,
      ...((activity === "wording" ||
        activity === "comments" ||
        activity === "suggestions" ||
        activity === "amendments" ||
        activity === "explanation") && { activity }),
    };
  }
  if (page === "text") {
    const params = new URLSearchParams(query);
    const line = params.get("line");
    const at = params.get("at");
    const note = params.get("note");
    return {
      kind: "text",
      set,
      ...(arg !== undefined && { doc: arg }),
      ...(line !== null && /^\d{1,9}$/.test(line) && { line: Number(line) }),
      ...(at !== null && LINK_PLACE.test(at) && { at }),
      ...(params.get("view") === "adopted" && { view: "adopted" }),
      ...(note !== null && PROPOSAL_ID.test(note) && { note }),
    };
  }
  if (page === "changes" && arg !== undefined && path.length === 3) return { kind: "changes", set, doc: arg };
  if (page === "admin") return { kind: "admin", set };
  if (page === "people") return { kind: "people", set };
  if (page === "reports") {
    const slug = (value: string | undefined): value is string => value !== undefined && /^[a-z0-9][a-z0-9-]*$/.test(value);
    const older = path[3];
    const newer = path[4];
    if (arg === "compare" && path.length === 5 && slug(older) && slug(newer)) return { kind: "reports", set, compare: [older, newer] };
    if (path.length === 3 && slug(arg))
      return { kind: "reports", set, edition: arg, ...(new URLSearchParams(query).get("view") === "complete" && { complete: true }) };
    return { kind: "reports", set, ...(query.startsWith("sel=") && { illustration: parseQuery(query) }) };
  }
  return { kind: "set", set, sel: parseQuery(query), ...(new URLSearchParams(query).get("filter") === "pending" && { filter: "pending" }) };
}

export function hashFor(route: Route): string {
  if (route.kind === "picker") return "#/";
  if (route.kind === "set") {
    const sel = route.sel;
    const parts = sel && sel.ids.length > 0 ? [`sel=${sel.ids.join(",")}`, ...extraParts(sel)] : [];
    if (route.filter) parts.push(`filter=${route.filter}`);
    return parts.length > 0 ? `#/${route.set}?${parts.join("&")}` : `#/${route.set}`;
  }
  if (route.kind === "idea") return `#/${route.set}/idea/${route.ideaId}`;
  if (route.kind === "proposal") return `#/${route.set}/p/${route.id}${route.activity ? `?activity=${route.activity}` : ""}`;
  if (route.kind === "text") {
    const parts = route.line === undefined ? [] : [`line=${route.line}`];
    if (route.at !== undefined) parts.push(`at=${encodeURIComponent(route.at)}`);
    if (route.view) parts.push(`view=${route.view}`);
    if (route.note !== undefined) parts.push(`note=${route.note}`);
    return `#/${route.set}/text${route.doc === undefined ? "" : `/${route.doc}`}${parts.length > 0 ? `?${parts.join("&")}` : ""}`;
  }
  if (route.kind === "changes") return `#/${route.set}/changes/${route.doc}`;
  if (route.kind === "admin") return `#/${route.set}/admin`;
  if (route.kind === "people") return `#/${route.set}/people`;
  if (route.kind === "reports") {
    if (route.compare) return `#/${route.set}/reports/compare/${route.compare.join("/")}`;
    if (route.edition) return `#/${route.set}/reports/${route.edition}${route.complete ? "?view=complete" : ""}`;
    const sel = route.illustration;
    return `#/${route.set}/reports${sel ? "?" + [`sel=${sel.ids.join(",")}`, ...extraParts(sel)].join("&") : ""}`;
  }
  if (route.kind === "instance") return "#/admin";
  if (route.kind === "setup") return "#/admin/setup";
  const parts = [`sel=${route.sel.ids.join(",")}`, ...extraParts(route.sel)];
  if (route.passage) parts.push(`passage=${route.passage.doc}:${route.passage.line}`);
  if (route.glance) parts.push("glance=1");
  return `#/${route.set}/combine?${parts.join("&")}`;
}

/** order, blanks and presentation mode: shared by the Proposals and Combined links so a selection round-trips through either. */
function extraParts(sel: Selection): string[] {
  const parts: string[] = [];
  if (sel.order) parts.push(`order=${sel.order[0]}>${sel.order[1]}`);
  for (const [pid, names] of Object.entries(sel.blanks)) {
    for (const [name, value] of Object.entries(names)) {
      parts.push(`blank.${pid}.${name}=${encodeURIComponent(value)}`);
    }
  }
  if (sel.present) parts.push("present=1");
  return parts;
}

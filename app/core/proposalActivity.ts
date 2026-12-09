import { atom } from "nanostores";
import { clearSuggestionDrafts, storeSuggestionDraft } from "./edit/suggestionDraft";
import { sha256Hex } from "./hash";
import { session, whoami, type Session } from "./session";

const ACTIVITY_SECTIONS = ["wording", "comments", "suggestions", "amendments"] as const;
export type ActivitySection = (typeof ACTIVITY_SECTIONS)[number];
type Item = string | number;
type Seen = { wording?: number; comments?: Item[]; suggestions?: Item[]; amendments?: Item[] };

export const ACTIVITY_PREFIX = "librecanon:activity:";
const owners = new WeakMap<Session, Promise<string | undefined>>();
export const activityChanged = atom(0);

export function activityOwner(who: Session | null): Promise<string | undefined> {
  if (!who) return Promise.resolve("public");
  if (who.activityOwner) return Promise.resolve(who.activityOwner);
  let owner = owners.get(who);
  if (!owner) {
    owner = whoami()
      .then((email) => (email ? sha256Hex(email.toLowerCase()) : undefined))
      .catch(() => undefined)
      .then((identity) => {
        if (!identity) owners.delete(who);
        return identity;
      });
    owners.set(who, owner);
  }
  return owner;
}

function key(owner: string, set: string, number: number) {
  return `${ACTIVITY_PREFIX}${owner}:${set}:${number}`;
}

export function readActivity(owner: string | undefined, set: string, number: number): Seen {
  try {
    return owner ? (JSON.parse(localStorage.getItem(key(owner, set, number)) ?? "{}") ?? {}) : {};
  } catch {
    return {};
  }
}

export function unseenItems<T extends Item>(current: T[], seen: readonly Item[] | undefined): T[] {
  if (!seen) return [];
  const read = new Set(seen);
  return current.filter((item) => !read.has(item));
}

export function markActivity(
  owner: string | undefined,
  set: string,
  number: number,
  section: ActivitySection,
  value: number | Item[],
  baseline = false,
) {
  if (!owner) return;
  const seen = readActivity(owner, set, number);
  const prior = seen[section];
  if (baseline && prior !== undefined) return;
  const next =
    typeof value === "number"
      ? Math.max(typeof prior === "number" ? prior : 0, value)
      : [...new Set([...(Array.isArray(prior) ? prior : []), ...value])];
  if (JSON.stringify(prior) === JSON.stringify(next)) return;
  try {
    localStorage.setItem(key(owner, set, number), JSON.stringify({ ...seen, [section]: next }));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* Totals stay available with storage disabled. */
  }
}

export async function markOwnActivity(set: string, number: number, section: ActivitySection, id: Item) {
  const who = session.get();
  if (!who) return;
  const owner = await activityOwner(who);
  if (session.get() === who && readActivity(owner, set, number)[section] !== undefined)
    markActivity(owner, set, number, section, section === "wording" ? Number(id) : [id]);
}

export function activityLabel(noun: string, total: number, unseen: number): string {
  const count = unseen || total;
  return count ? `${count} ${unseen ? "new " : ""}${noun}${count === 1 ? "" : "s"}` : "";
}

export async function forgetPrivateActivity(who: Session, set: string, current: () => boolean, target?: string | number) {
  const owner = await activityOwner(who);
  if (!owner || !current()) return;
  if (target === undefined) clearSuggestionDrafts(owner, set);
  else storeSuggestionDraft(JSON.stringify([owner, set, target]));
  if (typeof target === "string") return;
  const scope = `${ACTIVITY_PREFIX}${owner}:${set}:`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(scope) || (target !== undefined && key !== scope + target)) continue;
      const seen = readActivity(owner, set, Number(key.slice(scope.length)));
      if (seen.suggestions === undefined) continue;
      delete seen.suggestions;
      localStorage.setItem(key, JSON.stringify(seen));
    }
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* Storage may be disabled. */
  }
}

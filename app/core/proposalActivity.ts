import { atom } from "nanostores";
import { clearSuggestionDrafts, storeSuggestionDraft } from "./edit/suggestionDraft";
import { sha256Hex } from "./hash";
import type { PassageRecord } from "./passageIdeas";
import { session, whoami, type Session } from "./session";
import type { SnapProposal } from "./snapshot";

const ACTIVITY_SECTIONS = ["wording", "comments", "suggestions", "amendments"] as const;
export type ActivitySection = (typeof ACTIVITY_SECTIONS)[number];
type Item = string | number;
/** What "Updated" compares (SPEC §10): revision, status, comment count and withdrawn-comment count when this browser last opened the proposal. */
type Visit = [revision: number, status: string, comments: number, withdrawn: number];
export type Seen = {
  wording?: number;
  comments?: Item[];
  suggestions?: Item[];
  amendments?: Item[];
  /** Comment ids shown since they were posted, for "Waiting for you". */ mentions?: Item[];
  /** Declined suggestions their suggester chose to leave. */ left?: Item[];
  visit?: Visit;
};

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

const newestKey = (owner: string, set: string) => `${ACTIVITY_PREFIX}${owner}:${set}:newest`;

/** The highest proposal number this browser has been shown in the set: a later one is new. Undefined on a first visit. */
export function readNewest(owner: string | undefined, set: string): number | undefined {
  try {
    const stored = Number.parseInt((owner && localStorage.getItem(newestKey(owner, set))) || "", 10);
    return Number.isNaN(stored) ? undefined : stored;
  } catch {
    return undefined;
  }
}

export function markNewest(owner: string | undefined, set: string, number: number) {
  if (!owner || (readNewest(owner, set) ?? -1) >= number) return;
  try {
    localStorage.setItem(newestKey(owner, set), String(number));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* The mark is a convenience; storage may be disabled. */
  }
}

const ideasKey = (owner: string, set: string) => `${ACTIVITY_PREFIX}${owner}:${set}:ideas`;

/** Idea id → the `mentionedAt` this browser saw when the comment on adopted text was last opened. */
export function readIdeaMentions(owner: string | undefined, set: string): Record<string, string> {
  try {
    return owner ? (JSON.parse(localStorage.getItem(ideasKey(owner, set)) ?? "{}") ?? {}) : {};
  } catch {
    return {};
  }
}

export function markIdeaMention(owner: string | undefined, set: string, ideaId: string, mentionedAt: string) {
  if (!owner) return;
  const seen = readIdeaMentions(owner, set);
  if ((seen[ideaId] ?? "") >= mentionedAt) return;
  try {
    localStorage.setItem(ideasKey(owner, set), JSON.stringify({ ...seen, [ideaId]: mentionedAt }));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* The mark is a convenience; storage may be disabled. */
  }
}

/** A comment on adopted text was shown with its replies: whatever in it named the reader has been read. */
export function markThread(owner: string | undefined, set: string, record: Pick<PassageRecord, "idea" | "replies">) {
  if (!record.idea) return;
  const at = [...record.idea.revisions, ...record.replies].map((x) => x.at).sort();
  if (at.length) markIdeaMention(owner, set, record.idea.ideaId, at.at(-1)!);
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
  section: ActivitySection | "mentions" | "left",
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

const visitOf = (p: Pick<SnapProposal, "revision" | "status" | "comments">): Visit => [
  p.revision,
  p.status,
  p.comments.length,
  p.comments.filter((c) => c.withdrawnAt !== undefined).length,
];

/** True when this browser opened the proposal before and its revision, status or comments (added or withdrawn) changed since; never on a first visit. */
export function updatedSince(seen: Seen, p: Pick<SnapProposal, "revision" | "status" | "comments">): boolean {
  return seen.visit !== undefined && JSON.stringify(seen.visit) !== JSON.stringify(visitOf(p));
}

/** Opening a proposal clears its "Updated" mark: remember what it was as seen. */
export function markVisit(owner: string | undefined, set: string, p: Pick<SnapProposal, "number" | "revision" | "status" | "comments">) {
  if (!owner) return;
  const seen = readActivity(owner, set, p.number);
  if (seen.visit && !updatedSince(seen, p)) return;
  try {
    localStorage.setItem(key(owner, set, p.number), JSON.stringify({ ...seen, visit: visitOf(p) }));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* The mark is a convenience; storage may be disabled. */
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
  try {
    if (target === undefined) localStorage.removeItem(ideasKey(owner, set));
    else if (typeof target === "string") {
      const { [target]: gone, ...rest } = readIdeaMentions(owner, set);
      if (gone !== undefined) {
        localStorage.setItem(ideasKey(owner, set), JSON.stringify(rest));
        activityChanged.set(activityChanged.get() + 1);
      }
    }
  } catch {
    /* Storage may be disabled. */
  }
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

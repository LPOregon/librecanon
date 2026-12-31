import { atom } from "nanostores";
import { ACTIVITY_PREFIX } from "./activityKeys";
import { clearSuggestionDrafts, storeSuggestionDraft } from "./edit/suggestionDraft";
import { sha256Hex } from "./hash";
import { foldAddress } from "./members";
import { firstSession, session, whoami, type Session } from "./session";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const ACTIVITY_SECTIONS = ["wording", "comments", "suggestions", "amendments"] as const;
export type ActivitySection = (typeof ACTIVITY_SECTIONS)[number];
type Item = string | number;
/** What "Updated" compares (SPEC §10): revision, status, comment count and withdrawn-comment count as this browser last saw the proposal: opened, or as it stood at the first visit. */
type Visit = [revision: number, status: string, comments: number, withdrawn: number];
export type Seen = {
  wording?: number;
  comments?: Item[];
  suggestions?: Item[];
  amendments?: Item[];
  /** Comment ids naming the reader that they pressed Done on, in "Waiting for you". */ mentions?: Item[];
  /** Declined suggestions their suggester chose to leave; other "Waiting for you" lines pressed Done. */ left?: Item[];
  /** Withdrawal and assignment events read, by id, so "Since your last visit" says each once. */ gone?: Item[];
  visit?: Visit;
  /** The comment ids, and the withdrawn ones, that `visit` counts. */
  counted?: [number[], number[]];
};

const owners = new WeakMap<Session, Promise<string | undefined>>();
export const activityChanged = atom(0);

export function activityOwner(who: Session | null): Promise<string | undefined> {
  if (!who) return firstSession.then(() => "public");
  if (who.activityOwner) return Promise.resolve(who.activityOwner);
  let owner = owners.get(who);
  if (!owner) {
    owner = whoami()
      .then((email) => (email ? sha256Hex(foldAddress(email)) : undefined))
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

/**
 * What this browser last knew of the set as a whole. Kept as one value: the number alone while it holds nothing else, which is also how a
 * value written before the others were kept reads.
 */
export type SetMarks = {
  /** The highest proposal number at the first visit, never moved after: a later one is new. Undefined before that visit. */ newest?: number;
  /** The reader's role in the set when they were last told it. */ role?: string;
  /** The event id of the newest close told, 0 when there was none. */ closed?: number;
  /** Document id → the hash of its adopted text last told. */ texts?: Record<string, string>;
};

export function readSetMarks(owner: string | undefined, set: string): SetMarks {
  try {
    const stored: unknown = owner && JSON.parse(localStorage.getItem(newestKey(owner, set)) ?? "null");
    return typeof stored === "number" ? { newest: stored } : stored && typeof stored === "object" ? stored : {};
  } catch {
    return {};
  }
}

export function markSet(owner: string | undefined, set: string, marks: SetMarks) {
  if (!owner) return;
  const seen = readSetMarks(owner, set);
  const next = { ...seen, ...marks };
  if (JSON.stringify(next) === JSON.stringify(seen)) return;
  try {
    const bare = Object.keys(next).length === 1 && next.newest !== undefined;
    localStorage.setItem(newestKey(owner, set), JSON.stringify(bare ? next.newest : next));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* The mark is a convenience; storage may be disabled. */
  }
}

export const readNewest = (owner: string | undefined, set: string): number | undefined => readSetMarks(owner, set).newest;

const ideasKey = (owner: string, set: string) => `${ACTIVITY_PREFIX}${owner}:${set}:ideas`;

/** Idea id → the `mentionedAt` this browser saw when the reader last pressed Done on it. */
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

/** Adopted-text comments read: all of a document's written up to `at`, or the one `ideaId`. Beside the mentions, under names no idea has. */
const readUpTo = (id: string) => `@${id}`;

/** Whether the adopted-text comment is newer than what this browser has seen of its document, and not one answered with Done; never before the first read of it. */
export const isNewIdea = (seen: Record<string, string>, idea: { ideaId: string; at: string; anchor: { docId: string } }): boolean =>
  idea.at > (seen[readUpTo(idea.anchor.docId)] ?? "\uffff") &&
  seen[readUpTo(idea.ideaId)] === undefined &&
  (seen[idea.ideaId] ?? "") < idea.at;

/** `ideaId`: that one was opened. Without it, all of the document's up to `at` were seen; the marks of single ones older than that stay. */
export function markIdeasRead(owner: string | undefined, set: string, docId: string, at: string, ideaId?: string) {
  markIdeaMention(owner, set, readUpTo(ideaId ?? docId), at);
}

/** Whether the document's adopted-text comments were ever read here. */
export const ideasReadHere = (seen: Record<string, string>, docId: string): boolean => seen[readUpTo(docId)] !== undefined;

export function unseenItems<T extends Item>(current: T[], seen: readonly Item[] | undefined): T[] {
  if (!seen) return [];
  const read = new Set(seen);
  return current.filter((item) => !read.has(item));
}

/** Ids of the comments that can be news to the reader: their own never are, whichever browser wrote them. */
export function unseenComments(comments: SnapProposal["comments"], seen: readonly Item[] | undefined): number[] {
  const me = session.get()?.name;
  return unseenItems(
    comments.flatMap((c) => (c.id === undefined || c.by === me ? [] : [c.id])),
    seen,
  );
}

export function markActivity(
  owner: string | undefined,
  set: string,
  number: number,
  section: ActivitySection | "mentions" | "left" | "gone",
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

/** `visitOf` without what the reader wrote or withdrew elsewhere since the last visit: their own comments are never news to them. */
function visitByOthers(seen: Seen, p: Pick<SnapProposal, "revision" | "status" | "comments">): Visit {
  const me = session.get()?.name;
  const [comments, withdrawn] = seen.counted ?? [];
  const mine = (c: SnapProposal["comments"][number], counted: number[] | undefined) =>
    c.by === me && c.id !== undefined && counted !== undefined && !counted.includes(c.id);
  const [revision, status, all] = visitOf(p);
  return [
    revision,
    status,
    all - p.comments.filter((c) => mine(c, comments)).length,
    p.comments.filter((c) => c.withdrawnAt !== undefined && !mine(c, withdrawn)).length,
  ];
}

/** True when this browser has seen the proposal and its revision, status or comments (added or withdrawn) changed since; never before the first visit is recorded. */
export function updatedSince(seen: Seen, p: Pick<SnapProposal, "revision" | "status" | "comments">): boolean {
  return seen.visit !== undefined && JSON.stringify(seen.visit) !== JSON.stringify(visitByOthers(seen, p));
}
export const RESTATED = "restated on the new text";
/**
 * What a newer revision did, in the reader's words (SPEC §5): only one that changed the wording says so. An Update restates the same change
 * on a newer text; another writes the reasons again; what is left is a title or the competing versions, which copy the rest.
 */
function revisionWords(p: SnapProposal, seen: number): string {
  if ((p.wordingRevision ?? p.revision) > seen) return "wording changed";
  if ((p.wordingFrom ?? p.revision) <= seen) return "title or competing versions changed";
  return p.restatedAt !== undefined && p.restatedAt > (p.revisedAt ?? "") ? RESTATED : "reasons changed";
}

/**
 * What changed since the last visit, in words and in a fixed order; empty on a first visit.
 * `shown` is the row's line of activity (ProposalActivity): what it already says is not said again.
 */
export function changesSince(
  set: SetSnapshot,
  seen: Seen,
  p: SnapProposal,
  shown: { wording?: number | undefined; comments?: string | undefined } = {},
): string[] {
  if (seen.visit === undefined) return [];
  const [revision, status, comments, withdrawn] = seen.visit;
  const [nowRevision, nowStatus, nowComments, nowWithdrawn] = visitByOthers(seen, p);
  const def = set.config.statuses.find((s) => s.id === nowStatus);
  const label = (def?.label ?? nowStatus).toLowerCase();
  const added = nowComments - comments;
  return [
    ...(status === nowStatus ? [] : [def?.decided ? label : `status changed to ${label}`]),
    ...(revision === nowRevision || shown.wording !== undefined ? [] : [revisionWords(p, revision)]),
    ...(added > 0 && !shown.comments ? [`${added} new ${added === 1 ? "comment" : "comments"}`] : []),
    ...(nowWithdrawn > withdrawn ? ["comment withdrawn"] : []),
  ];
}

/** The event that withdrew a proposal still withdrawn. */
export const lastWithdrawal = (p: Partial<Pick<SnapProposal, "state" | "stateHistory">>) =>
  p.state === "withdrawn" ? p.stateHistory?.findLast((e) => e.event === "withdraw") : undefined;

/** The event that last gave a proposal to another person (worker/assign.ts). */
export const lastAssignment = (p: Partial<Pick<SnapProposal, "stateHistory">>) => p.stateHistory?.findLast((e) => e.event === "assigned");

/** Marks the events "Since your last visit" says once, a withdrawal and an assignment, as told. */
function markTold(
  owner: string | undefined,
  set: string,
  p: Pick<SnapProposal, "number"> & Partial<Pick<SnapProposal, "state" | "stateHistory">>,
) {
  const ids = [lastWithdrawal(p), lastAssignment(p)].flatMap((e) => (e ? [e.id] : []));
  if (ids.length) markActivity(owner, set, p.number, "gone", ids);
}

/** The proposal whose withdrawal took this one with it, from the cascade's note (worker/lifecycle.ts): not always its parent. */
export const wentWith = (e: { note?: string } | undefined): string | undefined =>
  // A chair's own note that starts with these words reads as the cascade's; accepted.
  /^Withdrawn with its parent, proposal (.+)$/.exec(e?.note ?? "")?.[1];

/** Opening a proposal clears its "Updated" mark: remember what it was as seen. */
export function markVisit(
  owner: string | undefined,
  set: string,
  p: Pick<SnapProposal, "number" | "revision" | "status" | "comments"> & Partial<Pick<SnapProposal, "state" | "stateHistory">>,
) {
  if (!owner) return;
  markTold(owner, set, p);
  const seen = readActivity(owner, set, p.number);
  if (seen.visit && !updatedSince(seen, p)) return;
  const counted: Seen["counted"] = [
    p.comments.flatMap((c) => c.id ?? []),
    p.comments.flatMap((c) => (c.withdrawnAt === undefined ? [] : (c.id ?? []))),
  ];
  try {
    localStorage.setItem(key(owner, set, p.number), JSON.stringify({ ...seen, visit: visitOf(p), counted }));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* The mark is a convenience; storage may be disabled. */
  }
}

/** The reader's own write: read, and the last visit moves by that change only, so it is never "Updated" and anyone else's change still is. */
export async function markOwnActivity(
  set: string,
  number: number,
  section: ActivitySection | "withdrawn" | "status",
  id: Item,
  answered?: Item,
) {
  const who = session.get();
  if (!who) return;
  const owner = await activityOwner(who);
  if (!owner || session.get() !== who) return;
  const seen = readActivity(owner, set, number);
  if (section !== "withdrawn" && section !== "status" && seen[section] !== undefined)
    markActivity(owner, set, number, section, section === "wording" ? Number(id) : answered === undefined ? [id] : [id, answered]);
  if (!seen.visit) return;
  // A resend after a lost answer: a count cannot say whose comment it is missing, so the ids it counts do.
  const at = section === "comments" ? 0 : section === "withdrawn" ? 1 : undefined;
  const counted: Seen["counted"] = seen.counted ?? [[], []];
  if (at !== undefined) {
    if (counted[at].includes(Number(id))) return;
    counted[at].push(Number(id));
  }
  const visit: Visit = [...seen.visit];
  if (section === "comments") visit[2] += 1;
  else if (section === "withdrawn") visit[3] += 1;
  else if (section === "wording" && visit[0] === Number(id) - 1) visit[0] = Number(id);
  // For a status, `id` is the one now recorded and `answered` the one it replaced.
  else if (section === "status" && visit[1] === answered) visit[1] = String(id);
  else return;
  try {
    localStorage.setItem(key(owner, set, number), JSON.stringify({ ...readActivity(owner, set, number), visit, counted }));
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* The mark is a convenience; storage may be disabled. */
  }
}

export function activityLabel(noun: string, total: number, unseen: number): string {
  const count = unseen || total;
  return count ? `${count} ${unseen ? "new " : ""}${noun}${count === 1 ? "" : "s"}` : "";
}

export async function forgetPrivateActivity(who: Session, set: string, current: () => boolean, target?: string | number, refused = true) {
  const owner = await activityOwner(who);
  if (!owner || !current()) return;
  if (target === undefined) clearSuggestionDrafts(owner, set);
  else storeSuggestionDraft(JSON.stringify([owner, set, target]));
  try {
    if (target === undefined) localStorage.removeItem(ideasKey(owner, set));
    else if (typeof target === "string") {
      const { [target]: gone, [readUpTo(target)]: read, ...rest } = readIdeaMentions(owner, set);
      if (gone !== undefined || read !== undefined) {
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
      if (seen.suggestions === undefined && (!refused || seen.left === undefined)) continue;
      delete seen.suggestions;
      if (refused) delete seen.left; // an expired sign-in is not a refusal: Done and Leave it stay
      localStorage.setItem(key, JSON.stringify(seen));
    }
    activityChanged.set(activityChanged.get() + 1);
  } catch {
    /* Storage may be disabled. */
  }
}

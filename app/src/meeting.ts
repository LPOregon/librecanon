// The chair's meeting, kept in this browser: event numbers, proposal ids, and one line the chair types for the minutes (SPEC §20). Only the
// item now before the committee also goes to the Worker, for the set's people.
// What is kept is raw; `readMeeting` checks it against the record each time it is read.
import { atom } from "nanostores";
import { send } from "../core/client";
import { INVISIBLE } from "../core/edit/paste";
import { agendaOf, lastEvent, orderOf, withItem, type Meeting } from "../core/meeting";
import { isWorkerSnapshot, type SetSnapshot } from "../core/snapshot";
import { snapshot } from "../core/state";
import type { LastResult } from "../core/voteForm";

const PREFIX = "librecanon/meeting/";
export const meetingKey = (owner: string, setId: string) => `${PREFIX}${owner}/${setId}`;

/** By storage key, so another person or set never reads this one's. */
export const keptMeetings = atom<Record<string, string | null>>({});

/** Kept in memory only, because storage refused it: what storage holds is older. */
const unstored = new Set<string>();
const hold = (key: string, raw: string | null) => keptMeetings.set({ ...keptMeetings.get(), [key]: raw });

/** Reads what this browser keeps under `key` and follows other tabs. Returns the cleanup. */
export function followMeeting(key: string): () => void {
  try {
    if (!unstored.has(key)) hold(key, localStorage.getItem(key));
  } catch {
    /* storage is a convenience: the meeting lasts until a reload */
  }
  const other = (e: StorageEvent) => {
    if (e.key !== key && e.key !== null) return;
    unstored.delete(key);
    hold(key, e.newValue);
  };
  window.addEventListener("storage", other);
  return () => window.removeEventListener("storage", other);
}

const itemOf = (m: Meeting | null) => (m && m.until === undefined ? m.cur : null);
/** The item a kept copy names, as far as its own text goes; `undefined` when it cannot be read, so the next one is sent. */
const keptItem = (raw: string | null | undefined): string | null | undefined => {
  try {
    return itemOf(raw ? (JSON.parse(raw) as Meeting) : null);
  } catch {
    return undefined;
  }
};

const SETTLE = 1000;
const RETRY = 10_000;
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
const latest = new Map<string, symbol>();
let sending: Promise<unknown> = Promise.resolve();
/** Settles once what is being sent has arrived or failed, so a read after it does not race it. */
export const meetingSent = () => sending;

/** What is kept now, this tab's or another's; `undefined` when it cannot be read. */
const keptNow = (key: string) => {
  try {
    return keptItem(unstored.has(key) ? keptMeetings.get()[key] : localStorage.getItem(key));
  } catch {
    return keptItem(keptMeetings.get()[key]);
  }
};

/**
 * Tells the Worker which item is before the committee. Best effort: a failed or refused send is tried once more, then left to
 * the next change, the bar's next mount or (for an ended meeting) its list's. Stepping through items sends only where the chair
 * settles; sends keep their order, and each sends what is kept when it goes, so a late one cannot undo another tab's End.
 */
export function echoMeeting(key: string, item: string | null): void {
  if (!isWorkerSnapshot(snapshot.get())) return;
  const [owner, set] = key.slice(PREFIX.length).split("/");
  clearTimeout(waiting.get(key));
  const mine = Symbol();
  latest.set(key, mine);
  const post = (again: boolean) =>
    (sending = sending.then(async () => {
      const now = keptNow(key);
      const body = { set, item: now === undefined ? item : now };
      // `keepalive`: an End that has started when the tab closes still arrives.
      const out = await send("/api/meeting", body, (url, init) => fetch(url, { ...init, keepalive: true }), owner).catch(() => null);
      // A newer echo of this meeting sends for itself.
      if (!out?.ok && again && latest.get(key) === mine)
        waiting.set(
          key,
          setTimeout(() => post(false), RETRY),
        );
    }));
  if (item === null) post(true);
  else
    waiting.set(
      key,
      setTimeout(() => post(true), SETTLE),
    );
}

/** A meeting with the line "Present, and who took the chair". `readMeeting` does not hand it on, so `keepMeeting` carries it. */
type Kept = Meeting & { present?: string };
export const MAX_PRESENT = 500;
/** That line in what is kept: plain text, never longer than the field takes. */
export function presentIn(raw: string | null | undefined): string {
  try {
    const line = raw ? (JSON.parse(raw) as { present?: unknown } | null)?.present : undefined;
    return typeof line === "string" ? line.replace(INVISIBLE, "").slice(0, MAX_PRESENT) : "";
  } catch {
    return "";
  }
}
/** Keeps the line with the meeting under `key`; with the meeting gone (dismissed in another tab) there is nothing to keep it with. */
export function keepPresent(key: string, line: string): void {
  const raw = keptMeetings.get()[key];
  if (raw) store(key, JSON.stringify({ ...(JSON.parse(raw) as Kept), present: line }));
}

/** The minutes as copied: the line under the heading, as it was typed, before the items. */
export const withPresent = (minutes: string, line: string): string => {
  const [heading, ...items] = minutes.split("\n");
  const names = line.trim().replace(/^present(?::|\s+were:?|\s+was:?)?\s*/i, "");
  return [heading, ...(names ? [`Present: ${names}`] : []), ...items].join("\n");
};

export function keepMeeting(key: string, m: Kept | null): void {
  const was = keptMeetings.get()[key];
  if (keptItem(was) !== itemOf(m)) echoMeeting(key, itemOf(m));
  // A new meeting brings its own, empty; any other change of this one keeps what was typed.
  store(key, m && JSON.stringify({ ...m, present: m.present ?? presentIn(was) }));
}

function store(key: string, raw: string | null): void {
  hold(key, raw);
  unstored.delete(key);
  try {
    if (raw === null) localStorage.removeItem(key);
    else localStorage.setItem(key, raw);
  } catch {
    unstored.add(key);
    /* storage is a convenience: the meeting lasts until a reload */
  }
}

/** A meeting begun now: at `item` where it was started on one, else on none until the chair goes to one (SPEC §5). */
export function newMeeting(set: SetSnapshot, today: string, item?: string): Meeting & { present: string } {
  const agenda = agendaOf(set, today, snapshot.get() ?? undefined);
  const at = item !== undefined && set.proposals.some((p) => p.id === item) ? item : undefined;
  const items = at === undefined ? agenda : withItem(set, agenda, at);
  return {
    since: lastEvent(set),
    items,
    cur: at ?? null,
    day: today,
    order: orderOf(set),
    orderAt: snapshot.get()?.revision ?? 0,
    present: "",
  };
}

/** The item before the committee, as this page last knew it: for the marks on the list and on its page. */
export const itemNow = atom<{ set: string; item: string } | null>(null);

/** The last result recorded between meetings since this page was loaded, for "Same as the last one". Never stored. */
export const lastResult = atom<LastResult | null>(null);

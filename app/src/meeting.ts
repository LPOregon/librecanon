// The chair's meeting, kept in this browser only: event numbers and proposal ids, never words (SPEC §20).
// What is kept is raw; `readMeeting` checks it against the record each time it is read.
import { atom } from "nanostores";
import { agendaOf, lastEvent, type Meeting } from "../core/meeting";
import type { SetSnapshot } from "../core/snapshot";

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

export function keepMeeting(key: string, m: Meeting | null): void {
  const raw = m && JSON.stringify(m);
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

export function newMeeting(set: SetSnapshot, today: string): Meeting {
  const items = agendaOf(set, today);
  return { since: lastEvent(set), items, cur: items[0] ?? null, day: today };
}

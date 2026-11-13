// Status-record marker for committee decisions (SPEC.md §5). Worker-safe:
// imports only js-yaml and core/marker.ts, so app/worker can use it.
import { dump } from "js-yaml";
import { isSafeName } from "./marker";

export type StatusRecord = {
  date?: string;
  by?: string;
  note?: string;
  tally?: { yes: number; no: number; abstain: number };
  ballot?: string;
};

export function buildStatusComment(status: string, r: StatusRecord): string {
  if (r.by !== undefined && !isSafeName(r.by)) throw new Error("unsafe name");
  for (const v of [r.note, r.ballot]) {
    if (v !== undefined && (v.includes("\n") || v.includes("\r") || v.includes("<!--") || v.includes("-->"))) throw new Error("unsafe field");
  }
  const data = {
    v: 1,
    status,
    ...(r.date ? { date: r.date } : {}),
    ...(r.by ? { by: r.by } : {}),
    ...(r.note ? { note: r.note } : {}),
    ...(r.tally ? { tally: r.tally } : {}),
    ...(r.ballot ? { ballot: r.ballot } : {}),
  };
  return `<!-- status\n${dump(data, { lineWidth: -1 }).trimEnd()}\n-->\nCommittee status${r.date ? ` (${r.date})` : ""}: ${status}${r.note ? ` — ${r.note}` : ""}${r.by ? ` — recorded by ${r.by}` : ""}\n`;
}

/** Label sync for Set status: add `status:<next>`, delete every other `status:*`. */
export function labelSyncOps(current: string[], next: string): { add: string[]; remove: string[] } {
  return { add: [`status:${next}`], remove: current.filter((l) => l.startsWith("status:") && l !== `status:${next}`) };
}

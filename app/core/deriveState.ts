// The status and lock a proposal or amendment is in, derived from its recorded events (SPEC.md §5, Status and committee
// decisions). One pure function for every writer and checker: the write endpoints use it to set `proposals.status_id` and
// `lock_state`, and restore and seed re-run it and refuse a mismatch. Events are applied in id order; one that is not a
// valid transition from where the item is leaves it unchanged, so history that was refused at write time cannot move it.

export type Lock = "draft" | "considering" | "decided";
export type Derived = { status: string; lock: Lock };
export type StatusConfig = {
  id: string;
  applies_to: Array<"proposal" | "amendment">;
  default?: boolean;
  decided?: boolean;
  roles?: string[];
  [key: string]: unknown;
};
/** Every kind of status event (SPEC §5): the Worker and a restore hold a row to this list, the table does not (SPEC §7). */
export const EVENT_KINDS = [
  "status",
  "consider",
  "return_to_drafting",
  "agree",
  "withdraw",
  "restore",
  "fold",
  "cycle-closed",
  "placement",
  "correction",
  "held-over",
  "hold-undone",
  "assigned",
  "outcome",
  "goes-with",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
/** One `status_events` row, reduced to what the derivation reads. */
export type StateEvent = { id: number; kind: EventKind; status: string; /** `reconsiders_event_id` */ reconsiders: number | null };

export function deriveState(events: readonly StateEvent[], statuses: readonly StatusConfig[], kind: "proposal" | "amendment"): Derived {
  const { status, lock } = walk(events, statuses, kind);
  return { status, lock };
}

/** The id of the decision that stands, or null: what a placement vote moves and a reconsideration cancels. */
export const standingDecision = (
  events: readonly StateEvent[],
  statuses: readonly StatusConfig[],
  kind: "proposal" | "amendment",
): number | null => walk(events, statuses, kind).standing;

type Progress = Derived & { standing: number | null };
type ProposalKind = "proposal" | "amendment";

function walk(events: readonly StateEvent[], statuses: readonly StatusConfig[], kind: ProposalKind): Progress {
  return advanceOrderedState(
    [...events].sort((a, b) => a.id - b.id),
    statuses,
    kind,
  );
}

export function advanceOrderedState(
  events: readonly StateEvent[],
  statuses: readonly StatusConfig[],
  kind: ProposalKind,
  previous?: Progress,
): Progress {
  const initial = statuses.find((s) => s.default && s.applies_to.includes(kind));
  if (!initial) throw new Error(`no default status for ${kind}`);
  let status = previous?.status ?? initial.id;
  let lock: Lock = previous?.lock ?? "draft";
  let standing = previous?.standing ?? null; // the event that made the current decision

  for (const e of events) {
    if (e.kind === "status") {
      if (e.reconsiders !== null) {
        // Only a reconsideration of the decision that stands counts. It cancels that decision and puts the question before the body
        // again as it stood before the vote (background: RONR 37:7): the default status, still under consideration, not a draft.
        if (lock === "decided" && e.reconsiders === standing) {
          status = initial.id;
          lock = "considering";
          standing = null;
        }
        continue;
      }
      const def = statuses.find((s) => s.id === e.status && s.applies_to.includes(kind));
      if (!def || lock === "decided") continue; // unknown, wrong kind, or a decision already stands
      status = def.id;
      if (def.decided) {
        lock = "decided";
        standing = e.id;
      }
    } else if (e.kind === "consider") {
      if (lock === "draft") lock = "considering";
    } else if (e.kind === "return_to_drafting") {
      if (lock === "considering") lock = "draft";
    }
    // agree changes the wording under consideration, not the status or lock; withdraw, restore, fold and cycle-closed change the proposal's state,
    // not its status or lock; a placement moves a decision within the report and a correction fixes a miscopied count, so neither changes either; held-over only records a date the item was put off to, and hold-undone takes one back; assigned changes whose proposal it is; outcome says what became of a closed one; goes-with says what it is taken together with.
  }
  return { status, lock, standing };
}

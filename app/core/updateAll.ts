import { atom } from "nanostores";
import { refusalText, saveWrite } from "./client";
import { isDecided } from "./decision";
import { packageList } from "./report";
import { underDecidedAgainst } from "./select";
import type { SetSnapshot, SnapProposal } from "./snapshot";

type Scope = "package" | "all";
/** A run is going: Admin keeps its own writes off until it ends, so none can take its place between two updates. */
export const updating = atom(false);
type Item = Pick<SnapProposal, "id" | "title"> & {
  outcome: "Updated" | "Skipped" | "Failed" | "Unconfirmed" | "Not attempted";
  reason?: string;
};
type Options = {
  current: () => SetSnapshot | undefined;
  stop: () => string | undefined;
  settle?: () => Promise<void>;
  save?: typeof saveWrite;
  /** Reads the record again: asked when an update is refused because its proposal moved, to tell one another run brought along from one that was edited. */
  refresh?: () => Promise<unknown>;
  /** Waits before the same proposal is sent again after "too many changes at once" (SPEC §20 rate limit). Without it, or after `WAITS` of them, the run stops. */
  wait?: () => Promise<unknown>;
};
/** At 10 seconds each, longer than the minute the Worker counts over. */
const WAITS = 9;

// Nothing decided against is measured against the adopted text (SPEC §19), and neither are its amendments, so no run takes them up.
// A declared minority report keeps the words its signers signed (SPEC §5).
const members = (set: SetSnapshot, scope: Scope) => {
  const inScope = scope === "package" ? packageList(set) : set.proposals.filter((p) => p.state === "open" && !underDecidedAgainst(set, p));
  return inScope.filter((p) => !p.minorityReport);
};

/** A run leaves this one alone. A decided one is updated like a draft and keeps its decision (SPEC §5). */
const votedOn = (set: SetSnapshot, p: SnapProposal) => p.locked && !isDecided(set, p);

/**
 * What the button says: the rows marked "Earlier text" that a run will update. Not one whose vote is open, and not an amendment
 * under a parent that is closed, or behind and not itself updated.
 */
// shortcut: a child that is behind only because its parent is counts, though the run may find it already up to date; an exact count needs the merge in the browser.
export function behindCount(set: SetSnapshot, scope: Scope): number {
  const byId = new Map(set.proposals.map((p) => [p.id, p]));
  const targets = new Set(members(set, scope).map((p) => p.id));
  const counted = (p: SnapProposal): boolean => {
    if (!targets.has(p.id) || p.behind?.result !== "rebased" || votedOn(set, p)) return false;
    for (let id = p.parentId; id;) {
      const parent = byId.get(id);
      if (!parent || parent.state !== "open" || (parent.behind && !counted(parent))) return false;
      id = parent.parentId;
    }
    return true;
  };
  return set.proposals.filter(counted).length;
}

class NoPost extends Error {
  constructor(
    message: string,
    readonly stop = false,
  ) {
    super(message);
  }
}

export async function updateAll(start: SetSnapshot, scope: Scope, options: Options): Promise<{ items: Item[]; message?: string }> {
  updating.set(true);
  try {
    return await runAll(start, scope, options);
  } finally {
    updating.set(false);
  }
}

async function runAll(
  start: SetSnapshot,
  scope: Scope,
  { current, stop, settle, save = saveWrite, refresh, wait }: Options,
): Promise<{ items: Item[]; message?: string }> {
  const byId = new Map(start.proposals.map((p) => [p.id, p]));
  const targets = new Map(members(start, scope).map((p) => [p.id, p]));
  const initiallyBehind = new Set([...targets.values()].filter((p) => p.behind).map((p) => p.id));
  const visited = new Set<string>();
  const ordered: SnapProposal[] = [];
  function visit(p: SnapProposal) {
    if (visited.has(p.id)) return;
    visited.add(p.id);
    const parent = p.parentId ? byId.get(p.parentId) : undefined;
    if (parent) visit(parent);
    if (targets.has(p.id)) ordered.push(p);
  }
  for (const p of targets.values()) visit(p);

  const items: Item[] = [];
  const unresolved = new Set<string>();
  let message: string | undefined;

  function check(target: SnapProposal): void {
    const stopped = stop();
    if (stopped) throw new NoPost(stopped, true);
    const set = current();
    if (!set || set.id !== start.id) throw new NoPost("The current record is unavailable.", true);
    const proposals = new Map(set.proposals.map((p) => [p.id, p]));
    const p = proposals.get(target.id);
    const wasBehind = initiallyBehind.has(target.id);
    if (!p || p.number !== target.number || p.state !== "open") {
      throw new NoPost(wasBehind ? "This proposal is no longer in scope." : "");
    }
    if (!p.behind) throw new NoPost(wasBehind ? "It is already up to date." : "");
    if (p.minorityReport) throw new NoPost("Its wording is frozen while it is a minority report.");
    if (scope === "package" && !packageList(set).some((member) => member.id === p.id)) {
      throw new NoPost("This proposal is no longer recommended.");
    }
    if (underDecidedAgainst(set, p)) throw new NoPost("It, or a proposal it amends, has been decided against.");
    if (votedOn(set, p)) throw new NoPost("The vote on this proposal is open.");
    if (p.behind.result === "conflict") throw new NoPost("No longer fits: it must be fitted by hand.");
    for (let id = p.parentId; id;) {
      const parent = proposals.get(id);
      if (!parent || parent.state !== "open") throw new NoPost(`Parent #${id} is unavailable or closed.`);
      if (unresolved.has(id) || parent.behind) throw new NoPost(`Parent #${id} must be updated first.`);
      id = parent.parentId;
    }
  }

  for (const target of ordered) {
    const { id, title, number, revision } = target;
    if (message) {
      const latest = current()?.proposals.find((p) => p.id === id);
      if (initiallyBehind.has(id) || latest?.behind) items.push({ id, title, outcome: "Not attempted", reason: message });
      continue;
    }
    try {
      if (settle) await settle();
      check(target);
      const attempt = () =>
        save(async (send) => {
          if (settle) await settle();
          check(target);
          return send(`/api/proposal/${number}/rebase`, { set: start.id, expectedRev: revision, expectedId: id, scope });
        });
      let out = await attempt();
      for (let waits = 0; wait && waits < WAITS && out.kind === "refused" && out.refusal.status === 429; waits++) {
        await wait();
        out = await attempt();
      }
      switch (out.kind) {
        case "saved":
          items.push({ id, title, outcome: "Updated" });
          break;
        case "saved-refresh-failed":
          message = "The update was saved, but the record could not be refreshed during the run.";
          items.push({ id, title, outcome: "Updated", reason: message });
          break;
        case "uncertain":
          message = "The outcome of the last update could not be confirmed.";
          items.push({ id, title, outcome: "Unconfirmed", reason: message });
          break;
        case "preflight-failed":
          message = out.message;
          items.push({ id, title, outcome: "Not attempted", reason: message });
          break;
        case "refused": {
          const { refusal } = out;
          if (
            refusal.error === "stale-revision" &&
            refresh &&
            (await refresh().then(
              () => true,
              () => false,
            ))
          )
            check(target);
          const reason =
            refusal.error === "stale-revision"
              ? "This proposal changed. Refresh the record before trying again."
              : refusal.error === "already-in-base" && target.parentId
                ? `#${target.parentId} already has this wording.`
                : refusalText(refusal);
          const skipped = [
            "out-of-package",
            "locked",
            "closed",
            "parent-behind",
            "parent-closed",
            "already-in-base",
            "not-behind",
          ].includes(refusal.error);
          items.push({ id, title, outcome: skipped ? "Skipped" : "Failed", reason });
          unresolved.add(id);
          if ([401, 403, 429].includes(refusal.status)) message = reason;
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof NoPost)) throw error;
      if (error.stop) message = error.message;
      if (error.message && (!error.stop || initiallyBehind.has(id) || current()?.proposals.some((p) => p.id === id && p.behind))) {
        items.push({ id, title, outcome: error.stop ? "Not attempted" : "Skipped", reason: error.message });
      }
    }
  }
  return { items, message };
}

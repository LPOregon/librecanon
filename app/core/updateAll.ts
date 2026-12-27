import { refusalText, saveWrite, send } from "./client";
import { isDecided } from "./decision";
import { packageList } from "./report";
import type { SetSnapshot, SnapProposal } from "./snapshot";

type Scope = "package" | "all";
type Item = Pick<SnapProposal, "id" | "title"> & {
  outcome: "Updated" | "Skipped" | "Failed" | "Unconfirmed" | "Not attempted";
  reason?: string;
};
type Options = {
  current: () => SetSnapshot | undefined;
  stop: () => string | undefined;
  settle?: () => Promise<void>;
  save?: typeof saveWrite;
  post?: typeof send;
};

const members = (set: SetSnapshot, scope: Scope) =>
  scope === "package" ? packageList(set) : set.proposals.filter((p) => p.state === "open");

/** A run leaves this one alone. A decided one is updated like a draft and keeps its decision (SPEC §5). */
const votedOn = (set: SetSnapshot, p: SnapProposal) => p.locked && !isDecided(set, p);

/** How many proposals a run over `scope` would try to update: what the button says. */
export const behindCount = (set: SetSnapshot, scope: Scope): number =>
  members(set, scope).filter((p) => p.behind && !votedOn(set, p)).length;

class NoPost extends Error {
  constructor(
    message: string,
    readonly stop = false,
  ) {
    super(message);
  }
}

export async function updateAll(
  start: SetSnapshot,
  scope: Scope,
  { current, stop, settle, save = saveWrite, post }: Options,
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
    if (scope === "package" && !packageList(set).some((member) => member.id === p.id)) {
      throw new NoPost("This proposal is no longer recommended.");
    }
    if (votedOn(set, p)) throw new NoPost("The vote on this proposal is open.");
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
      const out = await save(async (send) => {
        if (settle) await settle();
        check(target);
        return (post ?? send)(`/api/proposal/${number}/rebase`, { set: start.id, expectedRev: revision, expectedId: id, scope });
      });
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

import type { SetSnapshot } from "../core/snapshot";

type Rows = Pick<SetSnapshot, "proposals">;

/** What a live refresh changed in the Proposals list, in plain words ("2 new proposals, #5 changed status"), or "" when nothing the list shows moved. */
export function listChanges(before: Rows | undefined, after: Rows | undefined): string {
  if (!before || !after) return "";
  const was = new Map(before.proposals.map((p) => [p.id, p]));
  const added = after.proposals.filter((p) => !was.has(p.id)).length;
  const moved = after.proposals.filter((p) => {
    const old = was.get(p.id);
    return old !== undefined && (old.status !== p.status || old.state !== p.state);
  });
  const parts: string[] = [];
  if (added > 0) parts.push(`${added} new ${added === 1 ? "proposal" : "proposals"}`);
  // shortcut: names up to three numbers, then a count; a longer run is a bulk change the list itself shows.
  if (moved.length > 0)
    parts.push(
      moved.length <= 3 ? `${moved.map((p) => `#${p.id}`).join(", ")} changed status` : `${moved.length} proposals changed status`,
    );
  return parts.join(", ");
}

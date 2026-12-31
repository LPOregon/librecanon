<script lang="ts">
  // What an import of adopted text did to what the committee had on it, counted under its result (SPEC §19).
  import { untrack } from "svelte";
  import { movedSaid, proposalsSaid, wordingMoved } from "../core/importResult";
  import { loadPassages } from "../core/passageClient";
  import type { SetSnapshot } from "../core/snapshot";
  import { behindCount, updating } from "../core/updateAll";

  let {
    before,
    set,
    proposals = true,
    run = false,
  }: {
    /** The set as it was held when the import was sent. */
    before: SetSnapshot;
    set: SetSnapshot;
    /** Off where the screen says itself what became of the proposals. */
    proposals?: boolean;
    /** An update of every proposal follows the import: they are counted once it has ended. */
    run?: boolean;
  } = $props();

  const replaced = $derived(
    set.documents.flatMap((d) => {
      const was = before.documents.find((x) => x.id === d.id)?.base;
      return was && was.sha !== d.base.sha ? [{ id: d.id, was, now: d.base }] : [];
    }),
  );
  // The texts alone: each update of a proposal brings a new record, and the comments are read once.
  const texts = $derived(replaced.map(({ id, was, now }) => `${id}:${was.sha}:${now.sha}`).join(" "));
  let moved = $state.raw({ comments: 0, suggestions: 0 });
  $effect(() => {
    void texts;
    const [setId, list] = untrack(() => [set.id, replaced] as const);
    moved = { comments: 0, suggestions: 0 };
    let live = true;
    // Nothing for an admin without a role in the set, whom the Worker does not send them, nor where the read failed: the count is left out.
    for (const { id, was, now } of list)
      void loadPassages(setId, { docId: id }, () => live)
        .then((read) => {
          if (!live || !read) return;
          const more = wordingMoved(
            read.ideas,
            id,
            { sha: now.sha, previousSha: was.sha, previous: was.text },
            now.text,
            read.earlierTexts,
          );
          moved = { comments: moved.comments + more.comments, suggestions: moved.suggestions + more.suggestions };
        })
        .catch(() => {});
    return () => (live = false);
  });

  let ran = $state(false);
  $effect(() => {
    if ($updating) ran = true;
  });
  const settled = $derived(!run || (!$updating && (ran || behindCount(set, "all") === 0)));
  const said = $derived(settled ? [proposals ? proposalsSaid(before, set) : "", movedSaid(moved)].filter(Boolean).join(" ") : "");
</script>

<div aria-live="polite">
  {#if said}<p>{said}</p>{/if}
</div>

<script lang="ts">
  // What the latest import of a document changed (SPEC §19): each passage under its headings, and what the committee had on it.
  import { adoptedNote, changedText, ideasOn, proposalsOn, type DocumentChanges, type TouchedProposal } from "../../core/documentChanges";
  import { loadPassages } from "../../core/passageClient";
  import type { PassageList } from "../../core/passageIdeas";
  import { hashFor } from "../../core/route";
  import { publicRead } from "../../core/sample";
  import { session } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";
  import { readPassively } from "../../core/state";
  import DrawnText from "../DrawnText.svelte";

  let { set, doc }: { set: SetSnapshot; doc: string } = $props();

  // The address is anyone's to type: only a document of this set is read or named.
  const now = $derived(set.documents.find((d) => d.id === doc)?.base);
  const title = $derived(set.config.documents.find((d) => d.id === doc)?.title ?? doc);
  const adopted = $derived(now && adoptedNote(now.text));

  let changes = $state.raw<DocumentChanges | null>(null);
  let failure = $state<"none" | "denied" | "read" | null>(null);
  let tries = $state(0);
  const sha = $derived(now?.sha);
  $effect(() => {
    void [tries, $session];
    const [setId, docId, current] = [set.id, doc, sha];
    changes = null;
    failure = null;
    if (current === undefined) return;
    let live = true;
    void (async () => {
      try {
        const response = await fetch(publicRead(`/api/document-changes?${new URLSearchParams({ set: setId, doc: docId })}`), {
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(15_000),
        });
        if (!live) return;
        if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) return void (failure = "denied");
        if (response.status === 404) return void (failure = "none");
        if (!response.ok) throw new Error();
        const read = (await response.json()) as DocumentChanges;
        // Imported again since this page's record was read: the newer record starts this over.
        if (live && read.sha !== current) await readPassively();
        if (!live) return;
        if (read.sha !== current) throw new Error();
        changes = read;
      } catch {
        if (live) failure = "read";
      }
    })();
    return () => (live = false);
  });

  /** The committee's own list, sent only to people with a role in the set; without it the passages stand alone. */
  let list = $state.raw<PassageList | null>(null);
  $effect(() => {
    void $session;
    const [setId, docId] = [set.id, doc];
    list = null;
    if (sha === undefined) return;
    let live = true;
    loadPassages(setId, { docId }, () => live)
      .then((read) => {
        if (live) list = read;
      })
      .catch(() => {});
    return () => (live = false);
  });

  const shown = $derived(changes && now ? changedText(changes.previous, now.text) : null);
  const HOW: Record<TouchedProposal["how"], string> = {
    unfit: "no longer fits",
    earlier: "is on the earlier text",
    restated: "placed on the current text",
    current: "changes this passage",
  };
</script>

<main>
  {#if !now}
    <div class="empty">
      <h1 tabindex="-1">No such document</h1>
      <p><a href={hashFor({ kind: "text", set: set.id })}>Back to adopted text</a></p>
    </div>
  {:else}
    <div class="head">
      <p class="meta no-print"><a href={hashFor({ kind: "text", set: set.id, doc })}>Back to {title}</a></p>
      <h1 tabindex="-1">What changed: {title}</h1>
      {#if adopted}<p class="meta">Adopted {adopted}</p>{/if}
    </div>
    {#if shown && changes}
      {#if !shown.passages.length}<p>No passage changed.</p>{/if}
      {#each shown.passages as passage, k (k)}
        {@const proposals = proposalsOn(set, doc, changes.previous, passage)}
        {@const said = list ? ideasOn(list.ideas, doc, changes, now.text, passage, list.earlierTexts) : null}
        <div class="doc">
          {#each passage.headings as line (line)}
            {#if line.startsWith("### ")}<h3 class="context-head">{line.slice(4)}</h3>
            {:else}<h2 class="context-head">{line.slice(3)}</h2>{/if}
          {/each}
          <DrawnText blocks={passage.blocks} base={shown.base} edits={shown.edits} authorOf={() => ""} idPrefix="changed" />
        </div>
        {#if proposals.length || said?.suggestions.length || said?.comments}
          <ul class="meta">
            {#each proposals as p (p.id)}
              <li><a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id}</a> {HOW[p.how]}</li>
            {/each}
            {#each said?.suggestions ?? [] as s (s.ideaId)}
              <li>
                <a href={hashFor({ kind: "idea", set: set.id, ideaId: s.ideaId })}>{s.author}’s suggested wording</a>
                {s.fits ? "" : "no longer fits"}
              </li>
            {/each}
            {#if said?.comments}
              <li>
                <a href={hashFor({ kind: "text", set: set.id, doc })}>
                  {said.comments === 1 ? "1 comment was" : `${said.comments} comments were`} on the earlier wording
                </a>
              </li>
            {/if}
          </ul>
        {/if}
      {/each}
    {:else if failure === "none"}<p>No earlier text of this document is kept, so there is nothing to compare.</p>
    {:else if failure === "denied"}<p>Sign in to see what changed.</p>
    {:else if failure === "read"}
      <p role="alert">Couldn’t read what changed.</p>
      <button type="button" class="btn" onclick={() => tries++}>Try again</button>
    {:else}
      <div role="status" aria-label="Loading what changed">
        <span class="skeleton is-title"></span><span class="skeleton is-line"></span>
      </div>
    {/if}
  {/if}
</main>

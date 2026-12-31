<script lang="ts">
  // The proposals a member can borrow wording from for the passage(s) in the Editor (SPEC §9 Working passage). A local selection only:
  // it makes no request and never touches the route.
  import { tick } from "svelte";
  import { voteOpen } from "../../core/decision";
  import type { SourceUpdate } from "../../core/edit/passageSources";
  import type { Offer, Sources } from "../../core/edit/workbench";
  import type { SetSnapshot } from "../../core/snapshot";

  let {
    set,
    offers,
    sources,
    alternatives = [],
    updates = [],
    gone = [],
    fresh = [],
    wordingFor = () => [],
    passageLabels = [],
    onAccept = () => false,
    many,
    locked = false,
    fills = true,
    onChange,
  }: {
    set: SetSnapshot;
    /** The wording cannot change now (a vote on an amendment to it is open): the ticks are off. */
    locked?: boolean;
    /** A tick puts that proposal's wording in the field: not where the wording is typed afresh, or once something is typed. */
    fills?: boolean;
    offers: Offer[];
    sources: Sources;
    /** Declared alternatives ticked together (Combined's own sentences). */
    alternatives?: string[];
    /** Shared changes to a source the member is using: the pinned revision stays until one is accepted. */
    updates?: SourceUpdate[];
    /** Offered proposals the member had not been shown when the editor opened. */
    fresh?: string[];
    /** Sources that stopped contributing (withdrawn, built on a withdrawn amendment, or gone from the record). */
    gone?: string[];
    /** A source's wording over the passage(s), as pinned or as now shared. */
    wordingFor?: (id: string, which: "pinned" | "live") => string[];
    /** Each passage's name ("Change 2"), in `wordingFor`'s order: shown over its wording when there are several. */
    passageLabels?: string[];
    /** Use exactly the reviewed revision; false when a newer one arrived since. */
    onAccept?: (id: string, key: string) => boolean;
    many: boolean;
    onChange: (next: Sources) => void;
  } = $props();
  const uid = $props.id();
  /** The one source whose new revision is open for review, and which revision that was. */
  let reviewing = $state<{ id: string; key: string } | null>(null);
  const live = $derived(updates.filter((u) => u.state !== "withdrawn"));
  // A review for a row that is no longer there (unticked, withdrawn) is closed, so a later revision never opens one unasked.
  $effect(() => {
    if (reviewing && !live.some((u) => u.id === reviewing!.id)) reviewing = null;
  });
  // One polite line, changing only when what is available changes: typing in the field is never announced over.
  const announce = $derived(
    [
      ...live.map((u) => `Revision ${u.availableRevision} of #${u.id} is available.`),
      ...gone.map((id) => `#${id} is no longer available.`),
      ...(fresh.length ? [`New: ${fresh.map((id) => `#${id}`).join(", ")}.`] : []),
    ].join(" "),
  );
  const back = async (id: string) => {
    await tick();
    (document.getElementById(`${uid}-review-${id}`) ?? document.getElementById(`${uid}-pick-${id}`))?.focus();
  };
  const accept = (id: string, key: string) => {
    // Refused when a newer revision arrived since: the review stays open and says so, so nothing looks applied that was not.
    if (!onAccept(id, key)) return;
    reviewing = null;
    void back(id);
  };

  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const selectable = $derived(offers.filter((o) => o.state === "selectable").map((o) => o.id));
  // Kept in proposal order, as Combined keeps its selection.
  const toggle = (id: string, on: boolean) => {
    const next = on ? [...sources.ids, id] : sources.ids.filter((x) => x !== id);
    onChange({ ...sources, ids: set.proposals.map((p) => p.id).filter((x) => next.includes(x)) });
  };
  const selectAll = () =>
    onChange({ ...sources, ids: set.proposals.map((p) => p.id).filter((x) => sources.ids.includes(x) || selectable.includes(x)) });
  const clear = () => onChange({ ...sources, ids: [] });
</script>

<fieldset class="editor-sources">
  <legend>{many ? "Proposed changes to these passages" : "Proposed changes to this passage"}</legend>
  {#if fills && !locked && offers.some((o) => o.state === "selectable")}<p class="help">Tick one to start from its wording as well.</p>{/if}
  {#each alternatives as w (w)}<p class="help">{w}</p>{/each}
  {#if offers.length === 0}
    <p class="help">No other proposal changes this passage.</p>
  {:else}
    <div class="editor-actions">
      <button type="button" class="btn is-plain" disabled={selectable.every((id) => sources.ids.includes(id))} onclick={selectAll}>
        Select all
      </button>
      <button type="button" class="btn is-plain" disabled={sources.ids.length === 0} onclick={clear}>Clear</button>
    </div>
    <ul class="rows">
      {#each offers as o (o.id)}
        {@const p = byId.get(o.id)}
        <li class="row is-compact" class:is-withdrawn={o.state === "left-out"}>
          {#if o.state === "selectable"}
            <label class="check-cell">
              <input
                class="check"
                id={`${uid}-pick-${o.id}`}
                type="checkbox"
                checked={sources.ids.includes(o.id)}
                disabled={locked}
                onchange={(e) => toggle(o.id, e.currentTarget.checked)}
              />
              <span class="visually-hidden">Select #{o.id}</span>
            </label>
          {:else}<span class="check-cell"></span>{/if}
          <span class="id">#{o.id}</span>
          <span class="title" title={p?.title}>{p?.title}</span>
          <span class="meta">
            {#if o.state === "included"}{o.via === o.id ? "The wording you are writing on" : `Included with #${o.via}`}
            {:else if o.state === "left-out"}No longer fits the adopted text. It has to be fitted to it first.
            {:else}{(p && voteOpen(set, p)) ||
                (set.config.statuses.find((x) => x.id === p?.status)?.label ?? p?.status)}{#if fresh.includes(o.id)}{" "}· New since you
                opened this{/if}{/if}
          </span>
        </li>
      {/each}
    </ul>
  {/if}
  <p class="visually-hidden" role="status">{announce}</p>
  {#if updates.length > 0 || gone.length > 0}
    <ul class="editor-updates">
      {#each gone as id (id)}
        <li>
          <p>
            #{id} is no longer available (withdrawn, or built on a withdrawn amendment), so it no longer contributes to this passage. Your wording
            is kept.
          </p>
        </li>
      {/each}
      {#each live as u (u.id)}
        {@const review = reviewing?.id === u.id ? reviewing : null}
        <li>
          <p>
            Using revision {u.pinnedRevision} of #{u.id}.
            {u.availableRevision === u.pinnedRevision
              ? "Its wording here is different because the text it builds on has changed."
              : u.state === "moved"
                ? `Revision ${u.availableRevision} no longer changes this passage.`
                : `Revision ${u.availableRevision} is available.`}
            <button
              type="button"
              class="btn is-plain"
              id={`${uid}-review-${u.id}`}
              aria-expanded={review !== null}
              aria-controls={`${uid}-review-panel-${u.id}`}
              onclick={() => (reviewing = review ? null : { id: u.id, key: u.key })}
            >
              Review the new wording of #{u.id}
            </button>
          </p>
          {#if review}
            <div
              role="group"
              tabindex="-1"
              id={`${uid}-review-panel-${u.id}`}
              aria-label={`Review revision ${u.availableRevision} of #${u.id}`}
            >
              {#if review.key !== u.key}
                <p role="alert">
                  A newer revision arrived while you were reviewing. Review it before using it.
                  <button
                    type="button"
                    class="btn is-plain"
                    onclick={() => {
                      reviewing = { id: u.id, key: u.key };
                      void tick().then(() => document.getElementById(`${uid}-review-panel-${u.id}`)?.focus());
                    }}
                  >
                    Review the newer wording
                  </button>
                </p>
              {:else}
                <p class="meta">Revision {u.pinnedRevision} (in use)</p>
                {#each wordingFor(u.id, "pinned") as w, i}{#if many}<p class="meta" id={`${uid}-pinned-${u.id}-${i}`}>
                      {passageLabels[i]}
                    </p>{/if}
                  <blockquote class="editor-quote" aria-labelledby={many ? `${uid}-pinned-${u.id}-${i}` : undefined}>
                    {w || "(no wording here)"}
                  </blockquote>{/each}
                <p class="meta">Revision {u.availableRevision}</p>
                {#if u.state === "moved"}<p>This revision does not change this passage, so the adopted wording stands here.</p>
                {:else}{#each wordingFor(u.id, "live") as w, i}{#if many}<p class="meta" id={`${uid}-live-${u.id}-${i}`}>
                        {passageLabels[i]}
                      </p>{/if}
                    <blockquote class="editor-quote" aria-labelledby={many ? `${uid}-live-${u.id}-${i}` : undefined}>
                      {w || "(no wording here)"}
                    </blockquote>{/each}{/if}
                <div class="editor-actions">
                  <button
                    type="button"
                    class="btn is-plain"
                    onclick={() => {
                      reviewing = null;
                      void back(u.id);
                    }}
                  >
                    Keep using revision {u.pinnedRevision}
                  </button>
                  <button type="button" class="btn" onclick={() => accept(u.id, review.key)}>Use revision {u.availableRevision}</button>
                </div>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</fieldset>

<style>
  /* Level with the first line of the title: centred on a row of three lines the box read as the one below. */
  .editor-sources .row.is-compact > .check-cell {
    place-items: start center;
  }
</style>

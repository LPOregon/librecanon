<script lang="ts">
  // Machine review (SPEC §8; §9; §20): a proposal's latest advisory review, for the committee only. The reply is model output: plain
  // text rendered through Markdown.svelte, never acted on. Running a review is not a write to the record, so it takes no app-wide write
  // lock and other actions stay available while it runs. Nothing shows while review is off or to someone who may not read it.
  import { untrack } from "svelte";
  import Markdown from "../Markdown.svelte";
  import { loadReview, requestReview, type ReviewRead } from "../../core/client";
  import { watchPassage } from "../../core/passageUpdates";
  import { REVIEW_FAILURE } from "../../core/review";
  import { session } from "../../core/session";
  let { set, number, revision, canRun }: { set: string; number: number; revision: number; canRun: boolean } = $props();

  let loaded = $state.raw<ReviewRead | null>(null);
  let requesting = $state(false);
  let message = $state<string | null>(null);
  const headingId = $derived(`machine-review-${number}`);

  let issued = 0;
  let currentKey = "";
  /** `alive`: false once the panel or the session it was started for has gone, so a late answer never shows the wrong review. */
  const read = async (alive: () => boolean = () => true) => {
    const seq = ++issued;
    const forSet = set;
    const forNumber = number;
    const who = session.get();
    const next = await loadReview(forSet, forNumber);
    if (seq !== issued || !alive() || set !== forSet || number !== forNumber || session.get() !== who) return;
    loaded = next;
  };
  $effect(() => {
    const who = $session;
    void [set, number, revision, who];
    issued++; // a read in flight belongs to the revision, proposal or session before this one
    const key = `${set}:${number}:${who?.name ?? ""}:${who?.admin ?? false}:${who?.roles[set] ?? ""}`;
    if (key !== currentKey) {
      currentKey = key;
      loaded = null;
      requesting = false;
    }
    message = null;
    let mounted = true;
    if (!untrack(() => requesting)) void read(() => mounted).catch(() => {});
    // An automatic review finishes after the save that started it: look again the way the passage discussion does (SPEC §9).
    const stop = watchPassage((alive) => read(() => mounted && alive()));
    return () => {
      mounted = false;
      stop();
    };
  });

  const review = $derived(loaded?.review ?? null);
  const shown = $derived(!!loaded && loaded.enabled);
  const running = $derived(requesting || review?.state === "running");
  const stale = $derived(!!loaded && (loaded.stale || (review !== null && review.revs[String(number)] !== revision)));
  const label = $derived(
    review
      ? `Machine-generated suggestions from ${review.model}, for revision ${review.revs[String(number)] ?? "?"}. They advise only; nothing has been changed.`
      : "",
  );

  const run = async () => {
    const forSet = set;
    const forNumber = number;
    const who = session.get();
    requesting = true;
    message = null;
    const out = await requestReview(forSet, forNumber, revision);
    if (set !== forSet || number !== forNumber || session.get() !== who) return;
    requesting = false;
    if (out.ok) {
      // Only into a panel still shown: a read refused or turned off meanwhile (a role removed, review switched off) wins.
      if (!loaded?.enabled) return;
      issued++; // a watcher read that started before this answer must not put "running" back over it
      // Stale when the page moved on (an edit saved while this ran) from the revision the review covered.
      loaded = { ...loaded, review: out.review, stale: out.review.revs[String(forNumber)] !== revision };
      return;
    }
    message = out.message;
    if (out.reread) void read().catch(() => {});
  };
</script>

{#if shown}
  <section class="machine-review no-print" aria-labelledby={headingId}>
    <h2 id={headingId}>Machine review</h2>
    {#if review?.state === "done"}
      <p class="meta">{label}</p>
      {#if stale}<p class="notice">The wording has changed since this review.</p>{/if}
      <Markdown text={review.text ?? ""} minHeading={3} />
    {:else if review?.state === "failed"}
      <p class="notice" role="status">{REVIEW_FAILURE[review.reason ?? "endpoint-error"]}</p>
    {/if}
    {#if canRun && !loaded?.runnable && !running}
      <p class="meta">New reviews are paused for now. An admin can say why.</p>
    {:else if canRun}
      <p>
        <button type="button" class="btn" disabled={running} onclick={() => void run()}>
          {running ? "Reviewing…" : review ? "Review again" : "Review wording"}
        </button>
      </p>
    {/if}
    {#if message}<p class="notice" role="alert">{message}</p>{/if}
  </section>
{/if}

<style>
  .machine-review > * + * {
    margin-top: var(--s-3);
  }
  /* Model output can hold long unbroken lines: they wrap, so the page never scrolls sideways at 360 px. */
  .machine-review :global(pre) {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .machine-review :global(p),
  .machine-review :global(li) {
    overflow-wrap: anywhere;
  }
</style>

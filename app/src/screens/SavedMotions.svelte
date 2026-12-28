<script lang="ts">
  import { ownedDraftPrefix } from "../../core/edit/draft";
  import { checkMotion } from "../../core/edit/fileMotions";
  import { readDraft } from "../../core/edit/passage";
  import type { Motion, MotionReceipt } from "../../core/edit/motions";
  import { hashFor } from "../../core/route";
  import { session, sessionEpoch } from "../../core/session";

  let { setId, owner }: { setId: string; owner: string } = $props();
  let drafts = $state<{ key: string; document: string; target: string; rows: Motion[] }[]>();
  let unavailable = $state(false);
  let checking = $state(false);
  let checked = $state<Record<string, { text: string; receipt?: MotionReceipt }>>({});

  const load = () => {
    if (drafts) {
      drafts = undefined;
      return;
    }
    const mine = ownedDraftPrefix(owner);
    if (!mine) return;
    const prefix = mine + setId + "/";
    try {
      drafts = Object.keys(localStorage)
        .filter((key) => key.startsWith(prefix))
        .flatMap((key) => {
          const [document, target] = key.slice(prefix.length).split("/");
          const saved = readDraft(key, Number.MAX_SAFE_INTEGER, localStorage);
          return saved?.motions && document && target ? [{ key, document, target, rows: saved.motions }] : [];
        });
      unavailable = false;
    } catch {
      unavailable = true;
    }
  };

  const check = async (row: Motion) => {
    const epoch = sessionEpoch();
    const active = () => session.get()?.activityOwner === owner && sessionEpoch() === epoch;
    if (checking || !active()) return;
    checking = true;
    try {
      const result = await checkMotion(setId, row, owner);
      if (!active()) return;
      checked[row.filingKey] =
        result === "unseen"
          ? { text: "No filing found yet." }
          : result.filed
            ? { text: "Filed as #" + result.filed.id + ".", receipt: result.filed }
            : { text: "A different version was filed as #" + result.different.id + ".", receipt: result.different };
    } catch {
      if (active()) checked[row.filingKey] = { text: "Couldn't check the record. Try again." };
    } finally {
      checking = false;
    }
  };
</script>

<button type="button" class="btn is-plain" aria-expanded={drafts !== undefined} onclick={load}>Review saved separate proposals</button>
{#if unavailable}<p role="alert">Saved separate proposals could not be read from this browser.</p>{/if}
{#if drafts}
  {#if drafts.length === 0}
    <p role="status">No separate proposals saved in this browser.</p>
  {:else}
    <p class="help">
      Select the passage again to continue filing. If the target changed, review the saved wording here and copy any changes to a new draft.
    </p>
    {#each drafts as draft (draft.key)}
      <section aria-label={"Saved separate proposals for " + draft.document + ", " + draft.target}>
        <p class="meta">{draft.document} · {draft.target === "adopted" ? "Adopted text" : "#" + draft.target}</p>
        {#each draft.rows as row (row.filingKey)}
          {@const result = checked[row.filingKey]}
          {@const receipt = result?.receipt ?? row.filed}
          <details>
            <summary>{row.title || "Untitled proposal"}{row.filed ? " · Filed" : row.pendingHash ? " · Check filing" : " · Draft"}</summary>
            {#if row.pendingHash}
              <button type="button" class="btn" disabled={checking} onclick={() => check(row)}>Check the record</button>
            {/if}
            {#if result}<p role="status">{result.text}</p>{/if}
            {#if receipt}<p><a href={hashFor({ kind: "proposal", set: setId, id: receipt.id })}>Go to #{receipt.id}</a></p>{/if}
            <p class="wording">{row.wording}</p>
            {#each row.sections.filter((s) => s.text) as section, i (i)}
              <p class="meta">{section.heading}</p>
              <p class="wording">{section.text}</p>
            {/each}
          </details>
        {/each}
      </section>
    {/each}
  {/if}
{/if}

<style>
  .wording {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>

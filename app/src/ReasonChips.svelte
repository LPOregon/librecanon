<script module lang="ts">
  /** `text` with the tapped reason appended as a closing sentence. */
  export const withReason = (text: string, reason: string): string => {
    const t = text.trim();
    return t ? `${t}${/[.!?]$/.test(t) ? "" : "."} ${reason}.` : `${reason}.`;
  };
</script>

<script lang="ts">
  /** One-tap reasons for a small change (#119 S8): a tap fills the explanation, the person can still edit it. */
  let { pick }: { pick: (reason: string) => void } = $props();
  const REASONS = ["Fixes a typo", "Clarifies the wording", "Corrects a reference"];
</script>

<div class="chips" role="group" aria-label="Common reasons">
  {#each REASONS as r (r)}<button type="button" class="chip" onclick={() => pick(r)}>{r}</button>{/each}
</div>

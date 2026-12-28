<script lang="ts">
  import type { SetSnapshot, SnapProposal, StatusEntry } from "../../core/snapshot";
  import Sheet from "../Sheet.svelte";
  import DecidedWording from "./DecidedWording.svelte";

  type WordingBinding = Pick<StatusEntry, "boundRev" | "wording">;
  let { set, proposal }: { set: SetSnapshot; proposal: SnapProposal } = $props();
  let viewing = $state<{ title: string; entry: WordingBinding } | null>(null);
  let showing = $state(false);

  export const isOpen = () => showing;
  export function open(title: string, entry: WordingBinding) {
    viewing = { title, entry };
    showing = true;
  }
</script>

<Sheet bind:open={showing} title={viewing?.title ?? ""} footer={viewFooter} wide>
  {#if viewing}<DecidedWording {set} {proposal} entry={viewing.entry} />{/if}
</Sheet>
{#snippet viewFooter()}
  <button type="button" class="btn is-primary" onclick={() => (showing = false)}>Close</button>
{/snippet}

<script lang="ts">
  let { onReceipt }: { onReceipt?: () => void } = $props();
  let adjourned = $state(false);
</script>

<div class="porcupine easter-egg no-print">
  <button
    type="button"
    class="btn is-plain"
    aria-label={onReceipt ? "Read the lunch receipt" : "Nudge the sleeping porcupine"}
    title={onReceipt ? "Read the lunch receipt" : undefined}
    onclick={onReceipt ?? (() => (adjourned = true))}
  >
    <svg
      width={onReceipt ? 36 : 60}
      height={onReceipt ? 28 : 46}
      viewBox="0 0 48 36"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M4 25h34v4H4z" />
      {#if onReceipt}
        <path d="M34 26h11l-2 8-2-1-2 1-2-1-2 1z" fill="var(--paper)" />
        <path d="M37 29h5m-4 2h2" />
      {:else}
        <path d="M7 29v4h32v-4M5 33v2h32v-2" />
      {/if}
      <g class:adjourned>
        <path d="m6 20 1-7 5 2 1-7 5 4 2-7 5 6 4-4 3 8c3 0 4 4 8 5l-2 3c-2 2-5 2-11 2H13c-4 0-7-2-7-5Z" />
        {#if onReceipt}
          <circle cx="32" cy="19" r="1" fill="currentColor" stroke="none" />
        {:else}
          <path d="M30 19q2 2 4 0" />
        {/if}
        <path d="M15 24l-2 2m13-2-2 2" />
      </g>
    </svg>
  </button>
  {#if !onReceipt}
    <span role="status">{adjourned ? "Motion to adjourn." : ""}</span>
  {/if}
</div>

<style>
  .porcupine {
    display: inline-flex;
    align-items: center;
    gap: var(--s-2);
  }
  button {
    padding: var(--s-1);
  }
  .adjourned {
    transform: rotate(180deg);
    transform-origin: 23px 16px;
  }
  @media (prefers-reduced-motion: no-preference) {
    g {
      transition: transform 350ms ease;
    }
  }
</style>

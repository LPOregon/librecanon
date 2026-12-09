<script lang="ts">
  import { snapshot } from "../../core/state";

  // With easter_eggs: false this page is a plain lead + link (SPEC §8).
  const off = $derived(($snapshot?.easterEggs ?? true) === false);
</script>

<main>
  {#if off}
    <div class="empty">
      <h1 class="lead">Page not found</h1>
      <p><a href="#/">Back to the start</a></p>
    </div>
  {:else}
    <div class="empty">
      <h1 class="lead">You’re off the chart.</h1>
      <svg class="chart" width="160" height="160" viewBox="0 0 160 160" role="img" aria-label="The Nolan Chart, with a point outside it">
        <line class="axis" x1="45" y1="45" x2="115" y2="115" />
        <line class="axis" x1="115" y1="45" x2="45" y2="115" />
        <polygon class="diamond" points="80,10 150,80 80,150 10,80" />
        <circle class="dot" cx="128" cy="32" r="5" />
      </svg>
      <p class="meta">The Nolan Chart, after David Nolan (1943–2010), who founded the Libertarian Party in 1971.</p>
      <p><a href="#/">Back to the start</a></p>
    </div>
  {/if}
</main>

<style>
  .chart .diamond {
    fill: none;
    stroke: var(--ink);
    stroke-width: 1.5px;
  }
  .chart .axis {
    stroke: var(--ink);
    stroke-width: 1px;
  }
  .chart .dot {
    fill: var(--gold);
  }
</style>

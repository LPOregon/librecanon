<script lang="ts">
  let { onto, result }: { onto: string; result: "rebased" | "conflict" | "empty" } = $props();
  const where = onto === "main" ? "current main" : `#${onto}`;
  const text =
    result === "rebased"
      ? `Shown rebased onto ${where}. Update to make this permanent.`
      : result === "empty"
        ? "Already in main."
        : `Conflicts with newer ${where}: update needed.`;
</script>

<small class="behind-badge">{text}</small>

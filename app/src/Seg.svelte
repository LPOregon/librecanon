<script lang="ts" generics="T extends string">
  let {
    label,
    name,
    options,
    disabled = false,
    value = $bindable(),
  }: { label: string; name: string; options: { value: T; label: string }[]; value: T; disabled?: boolean } = $props();
</script>

<!-- DESIGN §7: 2 to 4 mutually exclusive views. Radios sit in a sunken track; the checked one is the thumb. -->
<fieldset class="seg" {disabled}>
  <legend class="visually-hidden">{label}</legend>
  {#each options as o (o.value)}
    <label><input type="radio" {name} value={o.value} bind:group={value} />{o.label}</label>
  {/each}
</fieldset>

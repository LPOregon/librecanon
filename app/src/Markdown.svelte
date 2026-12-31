<script lang="ts">
  import { fromMarkdown } from "mdast-util-from-markdown";
  import type { Nodes, Parent } from "mdast";
  import { asComment, drawable, isExternalHref, isSafeHref, tooCostly, tooDeep, typedBullets } from "../core/markdown";
  import { hashFor } from "../core/route";
  import type { SetSnapshot } from "../core/snapshot";

  // Single Markdown owner (§10, §20): no {@html} anywhere. Raw-HTML nodes and
  // unsafe-scheme links render as inert text; images render alt text only
  // (no external fetch). Unknown nodes render their children.
  // `minHeading`: the shallowest heading level to render, so text placed under a page's own h2 keeps the heading order (h1 becomes h3).
  // `comment`: the set, where this is a member's comment: its line breaks are kept and `#<id>` links to that proposal.
  let {
    text,
    minHeading = 1,
    comment,
  }: { text: string; minHeading?: number; comment?: Pick<SetSnapshot, "id" | "proposals"> | undefined } = $props();
  // A text the parser would take seconds over is not parsed at all.
  const parsed = $derived(tooDeep(text) || tooCostly(text) ? undefined : drawable(fromMarkdown(typedBullets(text))));
  const tree = $derived(
    parsed && comment
      ? asComment(parsed, new Set(comment.proposals.map((p) => p.id)), (id) => hashFor({ kind: "proposal", set: comment.id, id }))
      : parsed,
  );
</script>

{#snippet kids(parentNode: Parent)}
  {#each parentNode.children as child, i (i)}
    {@render renderNode(child)}
  {/each}
{/snippet}

{#snippet renderNode(n: Nodes)}
  {#if n.type === "text" || n.type === "inlineCode"}
    {#if n.type === "text"}{n.value}{:else}<code>{n.value}</code>{/if}
  {:else if n.type === "paragraph"}
    <p>{@render kids(n)}</p>
  {:else if n.type === "heading"}
    {@const level = Math.min(6, n.depth + minHeading - 1)}
    {#if level === 1}<h1>{@render kids(n)}</h1>
    {:else if level === 2}<h2>{@render kids(n)}</h2>
    {:else if level === 3}<h3>{@render kids(n)}</h3>
    {:else if level === 4}<h4>{@render kids(n)}</h4>
    {:else if level === 5}<h5>{@render kids(n)}</h5>
    {:else}<h6>{@render kids(n)}</h6>{/if}
  {:else if n.type === "emphasis"}<em>{@render kids(n)}</em>
  {:else if n.type === "strong"}<strong>{@render kids(n)}</strong>
  {:else if n.type === "delete"}<s>{@render kids(n)}</s>
  {:else if n.type === "code"}<pre><code>{n.value}</code></pre>
  {:else if n.type === "link"}
    {#if !n.url || !isSafeHref(n.url)}{@render kids(n)}
    {:else if isExternalHref(n.url)}<a href={n.url} target="_blank" rel="noopener noreferrer">{@render kids(n)}</a>
    {:else}<a href={n.url}>{@render kids(n)}</a>{/if}
  {:else if n.type === "image"}{n.alt}
  {:else if n.type === "list"}
    {#if n.ordered}<ol start={n.start ?? undefined}>{@render kids(n)}</ol>
    {:else}<ul>{@render kids(n)}</ul>{/if}
  {:else if n.type === "listItem"}<li>{@render kids(n)}</li>
  {:else if n.type === "blockquote"}<blockquote>{@render kids(n)}</blockquote>
  {:else if n.type === "break"}<br />
  {:else if n.type === "thematicBreak"}<hr />
  {:else if n.type === "html"}{n.value}
  {:else if "children" in n && Array.isArray((n as Parent).children)}{@render kids(n as Parent)}
  {:else if "value" in n && typeof (n as { value?: unknown }).value === "string"}{(n as { value: string }).value}
  {/if}
{/snippet}

{#snippet asWritten()}<p class="as-written">{text}</p>{/snippet}

<!-- A text too costly to parse, or one the tree cannot be drawn for, shows as plain text, so one stored text cannot blank the screen it is on. -->
{#key text}
  <svelte:boundary>
    {#if tree}{@render renderNode(tree)}{:else}{@render asWritten()}{/if}
    {#snippet failed()}{@render asWritten()}{/snippet}
  </svelte:boundary>
{/key}

<style>
  .as-written {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>

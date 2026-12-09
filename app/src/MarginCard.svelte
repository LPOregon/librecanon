<script lang="ts">
  import type { Snippet } from "svelte";
  import { fmtDateTime, fmtRelative } from "../core/format";
  import type { SnapComment } from "../core/snapshot";
  import Markdown from "./Markdown.svelte";

  /** A change's card in the margin of the text: what it is, its comments read-only, and a way to show it in place. */
  let {
    id,
    href,
    title,
    label,
    chip,
    shown,
    onToggle,
    combineHref,
    comments = [],
    commentHref,
    children,
  }: {
    id: string;
    href: string;
    title: string;
    /** What stands where "#id" does: an idea has no number. */
    label?: string;
    chip: Snippet;
    shown: boolean;
    /** Absent where showing is not offered (an amendment shown under no proposal of its own; the editor is open). */
    onToggle?: () => void;
    /** Absent on an idea: it is read in no Combined view and has no comments yet. */
    combineHref?: string;
    comments?: SnapComment[];
    /** Where a comment is written: the proposal's discussion (the text itself holds no form). */
    commentHref?: string;
    children?: Snippet;
  } = $props();
  let open = $state(false);
  const panel = $props.id();
</script>

<div class="margin-card" class:is-shown={shown} data-proposal-id={id}>
  <p class="head"><a class="id" {href}>{label ?? `#${id}`}</a> <a class="title" {href}>{title}</a></p>
  <p class="meta">{@render chip()}</p>
  {@render children?.()}
  <p class="acts">
    {#if onToggle}<button type="button" class="btn is-plain" aria-pressed={shown} onclick={onToggle}>Show change</button>{/if}
    {#if combineHref}<a href={combineHref}>Open in Combined</a>{/if}
    {#if commentHref}<button
        type="button"
        class="btn is-plain"
        aria-expanded={open}
        aria-controls={panel}
        onclick={() => {
          open = !open;
        }}
      >
        {comments.length === 1 ? "1 comment" : `${comments.length} comments`}
      </button>{/if}
  </p>
  {#if commentHref}<div id={panel} hidden={!open}>
      {#if comments.length === 0}
        <p class="meta">No comments yet.</p>
      {:else}
        {#each comments as c, i (i)}
          <article class="comment">
            <header>
              <span class="name">{c.by}</span>
              <time datetime={c.createdAt} title={fmtDateTime(c.createdAt)}>{fmtRelative(c.createdAt)}</time>
            </header>
            {#if c.quote}<blockquote><Markdown text={c.quote} /></blockquote>{/if}
            <Markdown text={c.body} />
          </article>
        {/each}
      {/if}
      <p><a href={commentHref}>Comment</a></p>
    </div>{/if}
</div>

<script lang="ts">
  // The popover only finds what was selected: the source-line ranges the rendered text carries (`data-para`, and `data-base-start` /
  // `data-base-end` / `data-owners` on a changed hunk). What to offer is the screen's decision, given as `resolve` (SPEC §9).
  import { tick } from "svelte";
  import type { SelectionHit } from "../../core/edit/selection";
  import { hashFor, parseHash } from "../../core/route";
  import {
    ensureWorkerSession,
    mayComment,
    notOnList,
    pendingResume,
    session,
    settleSession,
    type PassageResume,
  } from "../../core/session";
  import type { SetSnapshot } from "../../core/snapshot";
  import { readPassively, route } from "../../core/state";
  import { passageSource, type PopoverAction } from "../popoverActions";

  let {
    set,
    sourceIds = [],
    comparison,
    resolve,
    suggest,
  }: {
    set: SetSnapshot;
    sourceIds?: string[];
    comparison?: PassageResume["comparison"];
    suggest?: (docId: string, range: Range) => PopoverAction | undefined;
    resolve: (pick: SelectionHit, comparison?: PassageResume["comparison"]) => PopoverAction[];
  } = $props();
  const hintId = (label: string) => `selection-hint-${label.replace(/\W+/g, "-")}`;
  let menu: HTMLDivElement = $state()!;
  let actions = $state<PopoverAction[]>([]);
  let more = $state(false);
  // Only More-actions: show them flat rather than behind a lone "More".
  const flat = $derived(actions.every((a) => "more" in a));
  const lead = $derived(flat ? actions : actions.filter((a) => !("more" in a)));
  const rest = $derived(flat ? [] : actions.filter((a) => "more" in a));
  let intent: PassageResume | undefined;
  let restored = $state<PassageResume>();
  let restoredMenu = $state<HTMLDivElement>();
  let notice = $state("");
  let active = true;
  $effect(() => () => {
    active = false;
  });
  const currentHash = () => hashFor(parseHash(window.location.hash));
  // The restored menu is flat on purpose: the person already chose, so there is nothing to disclose.
  const choices = $derived(restored ? resolve(restored.pick, restored.comparison).filter((a) => "run" in a) : []);
  const unavailable = "That passage or action has changed. Select the passage again to continue.";

  async function restore(passage: PassageResume) {
    const sameRoute = () => active && currentHash() === passage.hash;
    let fresh = false;
    try {
      const result = await readPassively(undefined, sameRoute);
      fresh = result === "updated" || result === "same";
    } catch {
      /* require a fresh record before using saved coordinates */
    }
    await settleSession();
    await tick();
    if (!sameRoute() || !session.get()) return;
    if (!fresh || passageSource(set, passage.pick, sourceIds) !== passage.source) {
      notice = unavailable;
      return;
    }
    const offered = resolve(passage.pick, passage.comparison);
    if (passage.action === "propose") {
      const propose = offered.find((a) => "run" in a && a.propose);
      if (propose && "run" in propose) propose.run();
      else notice = unavailable;
      return;
    }
    if (!offered.some((a) => "run" in a)) {
      notice = unavailable;
      return;
    }
    restored = passage;
    await tick();
    restoredMenu?.querySelector("button")?.focus();
  }

  $effect(() => {
    const resume = $pendingResume;
    if (!resume?.passage || resume.set !== set.id || resume.passage.hash !== hashFor($route) || !$session) return;
    pendingResume.set(null);
    void restore(resume.passage);
  });

  $effect(() => {
    if (restored && (restored.hash !== hashFor($route) || $notOnList || ($session && !mayComment($session, set.id)))) restored = undefined;
  });

  function runRestored(label: string) {
    const passage = restored;
    if (!passage) return;
    restored = undefined;
    const action = resolve(passage.pick, passage.comparison).find((a) => a.label === label);
    if (currentHash() === passage.hash && passageSource(set, passage.pick, sourceIds) === passage.source && action && "run" in action)
      action.run();
    else notice = unavailable;
  }

  function runAction(action: PopoverAction) {
    const passage = intent;
    dismiss();
    if ("run" in action) {
      action.run();
    } else if (passage) {
      // Each button resumes its own action: a menu can offer two that sign in first.
      void ensureWorkerSession(undefined, undefined, { set: set.id, passage: { ...passage, action: action.signIn } });
    } else {
      notice = unavailable;
    }
  }
  let quote = "";
  let x = $state(0);
  let y = $state(0);
  let selectionRect: DOMRect | undefined;
  let pending: ReturnType<typeof setTimeout> | undefined;

  const dismiss = () => {
    clearTimeout(pending);
    pending = undefined;
    if (menu?.matches(":popover-open")) menu.hidePopover();
    quote = "";
    intent = undefined;
    actions = [];
  };
  const capture = () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return dismiss();
    const parent = (node: Node | null) => (node instanceof Element ? node : node?.parentElement);
    const start = parent(selection.anchorNode);
    const end = parent(selection.focusNode);
    const doc = start?.closest(".doc");
    if (
      !doc ||
      end?.closest(".doc") !== doc ||
      start?.closest("dialog, [popover]") ||
      end?.closest("dialog, [popover]") ||
      !selection.toString().trim()
    )
      return dismiss();
    const range = selection.getRangeAt(0);
    // Strictly inside: a triple-click ends at the very start of the next block, which must not count as selecting it.
    const covers = (el: Node) => {
      const whole = document.createRange();
      whole.selectNodeContents(el);
      return range.compareBoundaryPoints(Range.START_TO_END, whole) > 0 && range.compareBoundaryPoints(Range.END_TO_START, whole) < 0;
    };
    // The "#id title" note of a hunk, a conflict's heading, the Hide button under expanded text, a heading's own buttons (Copy link), the
    // notes beside a paragraph and the print copy of its adopted words are chrome, not wording: a selection may run across them, and they are
    // left out of the quote. A link, button or field anywhere else in the selection is not text to quote at all.
    const chrome =
      ".note, .conflict .heading, .conflict .id, .gap-hide, .versions-menu, .versions, .notes, .cards, .print-only, .para-tools, .draft-row, .sec-head > :not(h2, h3)";
    if (
      [...doc.querySelectorAll("a, button, input, textarea, select")].some((el) => covers(el) && !el.closest(chrome) && !el.matches(chrome))
    )
      return dismiss();
    const rect = range.getBoundingClientRect();
    const hits = (selector: string) => [...doc.querySelectorAll<HTMLElement>(selector)].filter((el) => covers(el) && !el.closest(chrome));
    const paras = hits("p[data-para]").map((el): [number, number] => {
      const [a, b] = el.dataset["para"]!.split("-").map(Number);
      return [a!, b!];
    });
    // Adopted sentences redrawn in a paragraph that changes elsewhere are still adopted text: they alone are not the change.
    const keptOnly = (el: Element) => {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const covered: Element[] = [];
      while (walk.nextNode()) {
        const node = walk.currentNode as Text;
        if (node.data.trim() && covers(node) && !node.parentElement!.closest(chrome)) covered.push(node.parentElement!);
      }
      return covered.length > 0 && covered.every((e) => e.closest("[data-kept]"));
    };
    const changed = hits("[data-owners][data-base-start]").filter((el) => !keptOnly(el));
    const hunks = changed.map((el) => ({
      start: Number(el.dataset["baseStart"]),
      end: Number(el.dataset["baseEnd"]),
      owners: el.dataset["owners"]!.split(" ").filter(Boolean),
      parentRelative: el.hasAttribute("data-parent-relative"),
    }));
    // On changed text the struck wording is not part of what the person means; paragraph breaks stay blank lines for a Markdown quote.
    let text = selection.toString();
    let quoted = text;
    const altered = hunks.length > 0 || [...doc.querySelectorAll(chrome)].some(covers);
    const inLabel = (range.commonAncestorContainer.parentElement ?? doc).closest(".blank.is-empty");
    if (inLabel && range.commonAncestorContainer.nodeType === Node.TEXT_NODE) quoted = `[${text.trim()}]`;
    else if (altered || hits(".blank.is-empty").length > 0) {
      const frag = range.cloneContents();
      frag.querySelectorAll(`del, ${chrome}`).forEach((el) => el.remove());
      frag.querySelectorAll("p, h2, h3").forEach((el) => el.append("\n\n"));
      const read = () => (frag.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
      if (altered) text = read();
      // A blank's square brackets are drawn by CSS and are not in the selection: without them its label reads as words of the rule.
      frag.querySelectorAll(".blank.is-empty").forEach((el) => (el.textContent = `[${el.textContent.trim()}]`));
      quoted = read();
    }
    const marked = doc.closest<HTMLElement>("[data-doc-id], [data-other-doc]")?.dataset;
    const docId = marked?.["docId"] ?? marked?.["otherDoc"];
    // Another proposal's wording is not this one's to suggest on.
    const action = marked?.["docId"] && suggest?.(marked["docId"], range.cloneRange());
    // Where the paragraph is drawn with proposed changes it no longer reads as the source does, so the sentence is the context.
    const para = start?.closest("p, h2, h3");
    const block = (para?.querySelector("ins, del, .versions-menu") && start?.closest(".line")) || para;
    let highlight: SelectionHit["highlight"];
    if (!start?.closest(`del, ${chrome}`) && !end?.closest(`del, ${chrome}`)) highlight = { text: text.trim() };
    if (highlight && block && end && block.contains(end)) {
      const readable = (part: DocumentFragment) => {
        part.querySelectorAll(`del, ${chrome}`).forEach((el) => el.remove());
        return part.textContent ?? "";
      };
      const before = document.createRange();
      before.selectNodeContents(block);
      const context = readable(before.cloneContents());
      before.setEnd(range.startContainer, range.startOffset);
      highlight = { text: readable(range.cloneContents()), block: { text: context, start: readable(before.cloneContents()).length } };
    }
    const pick: SelectionHit = { quote: quoted, docId, paras, hunks, ...(highlight && { highlight }) };
    // Comment leads, the wording action is second, and what `more` marks sits under More.
    const offered = text.trim().length >= 3 ? resolve(pick) : [];
    const primary = offered.filter((a) => !("more" in a));
    const found = [...primary.slice(0, 1), ...(action ? [action] : []), ...primary.slice(1), ...offered.filter((a) => "more" in a)];
    if (found.length === 0) return dismiss();
    restored = undefined;
    notice = "";
    selectionRect = rect;
    quote = quoted;
    intent = undefined;
    const signIn = found.find((a) => "signIn" in a);
    if (signIn && docId) {
      const resumePick = { ...pick, docId };
      const source = passageSource(set, resumePick, sourceIds);
      if (source !== undefined) intent = { hash: hashFor(route.get()), pick: resumePick, source, action: signIn.signIn, comparison };
    }
    actions = found;
    more = false;
    clearTimeout(pending);
    pending = setTimeout(() => {
      pending = undefined;
      if (!quote) return;
      if (!menu.matches(":popover-open")) menu.showPopover();
      const box = menu.getBoundingClientRect();
      x = Math.max(0, Math.min(rect.left, window.innerWidth - box.width));
      // Touch: the finger and the native handles are below the selection, so the menu goes above it first.
      const gap = parseFloat(getComputedStyle(document.documentElement).fontSize) / 2; // --s-2
      const below = rect.bottom + gap;
      const above = rect.top - box.height - gap;
      const fits = (top: number) => top >= 0 && top + box.height <= window.innerHeight;
      const [first, second] = touch ? [above, below] : [below, above];
      y = Math.max(0, Math.min(window.innerHeight - box.height, fits(first) ? first : fits(second) ? second : first));
    });
  };
  // More makes the menu taller after it was placed: pull it back up so every item stays inside the window.
  const keepOnScreen = () => {
    y = Math.max(0, Math.min(y, window.innerHeight - menu.getBoundingClientRect().height));
  };
  const onMouseUp = (event: MouseEvent) => {
    if (!(event.target as Element).closest("[popover]")) capture();
  };
  const onScroll = () => {
    const current = window.getSelection();
    if (!current?.rangeCount || !selectionRect) return dismiss();
    const rect = current.getRangeAt(0).getBoundingClientRect();
    if (rect.top !== selectionRect.top || rect.left !== selectionRect.left) dismiss();
  };
  // The pointer in use, not the device class: a touchscreen laptop is both. Starts from the primary pointer.
  let touch = matchMedia("(pointer: coarse)").matches;
  const onPointerDown = (e: PointerEvent) => {
    touch = e.pointerType === "touch";
  };
  // Touch selection ends with no mouseup: follow the selection itself, after it settles.
  let settle: ReturnType<typeof setTimeout> | undefined;
  const onSelectionChange = () => {
    if (!touch) return; // a mouse drag ends with mouseup; only touch has no such event
    clearTimeout(settle);
    settle = setTimeout(capture, 300);
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.shiftKey && event.key.startsWith("Arrow")) capture();
  };
  $effect(() => {
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keyup", onKeyUp);
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", dismiss);
    return () => {
      clearTimeout(pending);
      clearTimeout(settle);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", dismiss);
    };
  });
</script>

<div
  bind:this={menu}
  popover="auto"
  class="menu selection-menu"
  style={`--selection-x: ${x}px; --selection-y: ${y}px`}
  ontoggle={(e) => {
    if (e.newState === "closed") quote = "";
  }}
>
  {#each lead as a (a.label)}
    <button
      type="button"
      aria-label={"hint" in a ? a.label : undefined}
      aria-describedby={"hint" in a ? hintId(a.label) : undefined}
      onclick={() => runAction(a)}
    >
      <span>{a.label}</span>{#if "hint" in a}<span class="help" id={hintId(a.label)}>{a.hint}</span>{/if}
    </button>
  {/each}
  {#if rest.length > 0}
    <button
      type="button"
      aria-expanded={more}
      aria-controls="more-actions"
      onclick={() => {
        more = !more;
        void tick().then(keepOnScreen);
      }}
    >
      More
    </button>
    {#if more}<div id="more-actions">
        {#each rest as a (a.label)}
          <button
            type="button"
            aria-label={"hint" in a ? a.label : undefined}
            aria-describedby={"hint" in a ? hintId(a.label) : undefined}
            onclick={() => runAction(a)}
          >
            <span>{a.label}</span>{#if "hint" in a}<span class="help" id={hintId(a.label)}>{a.hint}</span>{/if}
          </button>
        {/each}
      </div>{/if}
  {/if}
  {#if !lead.some((a) => "signIn" in a)}<p class="meta">Your selection stays until you clear it.</p>{/if}
</div>

{#if notice}<p class="meta" role="status">{notice}</p>{/if}
{#if restored && choices.length > 0}
  <div role="group" aria-label="Selected passage actions" bind:this={restoredMenu}>
    <blockquote>{restored.pick.quote}</blockquote>
    {#each choices as a (a.label)}<button type="button" class="btn is-plain" onclick={() => runRestored(a.label)}>{a.label}</button>{/each}
    <button
      type="button"
      class="btn is-plain"
      onclick={() => {
        restored = undefined;
      }}
    >
      Dismiss
    </button>
  </div>
{/if}

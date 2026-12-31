<script lang="ts">
  // The card under the paragraph being typed on (SPEC §9): what will change, what it competes with, and the only buttons that send it.
  import { onMount, tick, untrack } from "svelte";
  import { readFiling, refusalText, saveWrite } from "../core/client";
  import { changePreview, filedOnSince, listed, reasonHeading, rivalsOf, titleIsOurs, typedText } from "../core/edit/inline";
  import { roleNow } from "../core/edit/roleNow";
  import { titleWarning } from "../core/titleWarning";
  import { visible } from "./stripHidden";
  import { noBreak, typedTitle } from "./titleBox";
  import { PROPOSAL_LIMITS, relatedMeanwhile, stillWorded } from "../core/edit/draft";
  import { touchesHunk } from "../core/edit/selection";
  import { cutText } from "../core/format";
  import { linesOfWording, wordingOf } from "../core/edit/split";
  import { inputProblems } from "../core/merge/blank-lines";
  import { editsOf } from "../core/merge/difflib";
  import { splitlines } from "../core/merge/merge";
  import { blankWords, type BlankPart } from "../core/redline";
  import { loadPassages } from "../core/passageClient";
  import { hashFor } from "../core/route";
  import { markOwnActivity } from "../core/proposalActivity";
  import { readersLine, withdrawLine } from "../core/proposalView";
  import { ensureWorkerSession, loadSession, mayComment, mayPropose, notOnList, session, sessionEpoch } from "../core/session";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { readPassively, refreshSnapshot, snapshot, textDraft, writeRecovery, type TextDraft } from "../core/state";
  import { draftTitle, filing, forget, isDirty, keyOf, type How } from "./textDraft";

  let {
    set,
    d,
    p,
    can,
    to,
    redacted,
    reading,
    stale,
    held = $bindable(false),
    inMeeting = false,
    onRead,
    onType,
    onSent,
    onDiscard,
    onSwitch,
    onFull,
  }: {
    set: SetSnapshot;
    d: TextDraft;
    /** The proposal typed on; absent for the adopted text. */
    p?: SnapProposal;
    /** Which sends are open on `p`; null when none is, and for the adopted text. */
    can: { save: boolean; agree: boolean; suggest: boolean; amend: boolean; reopens: boolean } | null;
    /** Whom a suggestion goes to; empty while that is not known. */
    to: string;
    redacted: boolean;
    /** The proposal's record, which says who may do what, is on its way or could not be read. */
    reading: "waiting" | "failed" | null;
    /** The text or the proposal changed under the field. */
    stale: boolean;
    /** A suggestion was sent and its answer is not known: its words stay as they were sent. */
    held?: boolean;
    /** The meeting is on this proposal: what the committee agrees is recorded, so that button leads. */
    inMeeting?: boolean;
    onRead: () => void;
    onType: (patch: Partial<TextDraft>) => void;
    onSent: (how: How, id: string, rivals: string[], key: string, to: string) => void;
    onDiscard: () => void;
    /** Carry the words on as another kind of send. */
    onSwitch: (mode: Other | "idea") => void;
    onFull: () => void;
  } = $props();

  type Other = "edit" | "suggest" | "amend";
  let busy = $state(false);
  // What the record held when this form opened, and what has been warned of since. Kept here only (SPEC §9).
  const known = untrack(() => new Set(set.proposals.map((x) => x.id)));
  let filed = $state<string[]>([]);
  let checking = $state(false);
  let error = $state<string | null>(null);
  let refusedStale = $state(false);
  /** The last save was refused only because competing versions were related; `stale` takes over once the wording itself moves. */
  let related = $state(false);
  let unconfirmed = $state(false);
  let retitling = $state(false);
  const title = $derived(draftTitle(set, d, p));
  /** Their own Why is open to be changed; `whyCleared` while its field is empty, which sends nothing. */
  let rewhying = $state(false);
  let whyCleared = $state(false);
  const focusField = (id: string) => void tick().then(() => document.getElementById(id)?.focus());
  let card = $state<HTMLElement>();
  // When the field opens, move the page so the button stays on screen, if field and card fit. Never on a keystroke.
  onMount(() => {
    const frame = requestAnimationFrame(() => {
      const field = card?.closest(".draft-row")?.querySelector("textarea");
      if (!card || !field) return;
      const style = getComputedStyle(card);
      const top = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + parseFloat(style.scrollMarginTop);
      // The phone's nav and a pinned meeting bar cover the foot of the window.
      const bottom = Math.min(
        window.innerHeight,
        ...[...document.querySelectorAll(".nav, .meeting-bar")]
          .filter((el) => getComputedStyle(el).position !== "static")
          .map((el) => el.getBoundingClientRect().top)
          .filter((y) => y > window.innerHeight / 2),
      );
      const f = field.getBoundingClientRect().top;
      // Down to the buttons: the "who sees it" line under them may fall below the fold.
      const end = (card.querySelector(":scope > .toolbar") ?? card).getBoundingClientRect().bottom;
      if (end - f > bottom - top) return;
      // Room for the changed sentence that appears above the button.
      const room = 3 * parseFloat(style.fontSize) * 1.5;
      const by = Math.min(f - top, end + room - bottom);
      if (by > 0) window.scrollBy(0, by);
    });
    return () => cancelAnimationFrame(frame);
  });
  /** The id the record was read for and does not hold. */
  let notThere = $state<string>();
  let settling = $state(false);
  let unread = $state(false);

  /** The button for what this draft is; "Record as agreed wording" stands beside it. */
  const main = $derived.by((): How | null => {
    if (!d.target) return d.mode === "idea" ? "idea" : "new";
    if (d.mode === "suggest") return can?.suggest ? "suggest" : null;
    if (d.mode === "amend") return can?.amend ? "amend" : null;
    return can?.save ? "save" : null;
  });
  const agree = $derived(!!can?.agree);
  /** Filed beside `p` rather than as its next wording. */
  const beside = $derived(d.mode === "suggest" || d.mode === "amend");
  const again = $derived(
    main === "suggest"
      ? to
        ? `Suggest to ${to}`
        : "Suggest"
      : main === "amend"
        ? "Propose as an amendment"
        : main === "idea"
          ? "Suggest"
          : "Propose",
  );
  /** The gold button's words, for the line that names it; null where nothing can be sent. */
  const primary = $derived(
    inMeeting && agree ? "Record as agreed wording" : main ? (main === "save" ? "Save" : again) : agree ? "Record as agreed wording" : null,
  );

  const before = $derived(beside ? d.initial : wordingOf(splitlines(d.adopted), d.start, d.end));
  const changed = $derived(changePreview(linesOfWording(before), linesOfWording(d.text)));
  /** The sentences these words change, on the adopted text. */
  const hunks = () =>
    editsOf(splitlines(d.adopted), splitlines(typedText(d))).filter((e) => touchesHunk(e, { start: d.start, end: d.end }));
  const rivals = $derived.by(() => {
    // An amendment is read against its parent, and a suggestion competes with nothing until its author takes it.
    if (beside && !agree) return [];
    return rivalsOf(set, d.doc, p, splitlines(d.adopted), hunks());
  });
  const blanks = (text: string) => text.split("[[").length;
  const newBlank = $derived(blanks(d.text) > blanks(d.initial));
  const problems = $derived(inputProblems(splitlines(typedText(d))));
  const unchanged = $derived(d.text === d.initial);
  // The Worker would accept a revision that changes nothing from the adopted text; withdrawing is how that is said.
  const adoptedAgain = $derived(
    !!p &&
      (!beside || agree) &&
      splitlines(typedText(d)).join("") === splitlines(d.adopted).join("") &&
      Object.entries(p.edits).every(([doc, edits]) => doc === d.doc || edits.length === 0),
  );
  // Not while sending: the write refreshes the record before it returns, and that change is this card's own.
  const isStale = $derived((stale && !busy) || refusedStale);
  // Words are sent only as the person who typed them: with no session, or another one, nothing leaves (SPEC §20).
  const signedOut = $derived($session?.activityOwner !== d.owner);
  const closed = $derived(!!d.target && !main && !agree && !reading);
  const unanswered = $derived(!!d.filingKey && !busy);
  // An amendment is sent again under its key, which settles it; one that can no longer be sent is looked for instead.
  const unsettled = $derived(
    !!p &&
      !!d.filingKey &&
      d.filingKey !== notThere &&
      (d.mode === "suggest" || (d.mode === "amend" && !main && !reading && !signedOut && !busy)),
  );
  // The person could propose when they began here, and cannot now: a role changed under the words (SPEC §9).
  const role = $derived($session?.roles[set.id]);
  const began = untrack(() => mayPropose($session, set.id));
  const lowered = $derived(began && !signedOut && !mayPropose($session, set.id));
  /** What the words can go as now. */
  const lowerTo = $derived.by((): "idea" | "suggest" | null => {
    if (!lowered || role === undefined || busy || d.filingKey) return null;
    if (!d.target) return d.mode === "new" ? "idea" : null;
    return (d.mode === "edit" || d.mode === "amend") && can?.suggest ? "suggest" : null;
  });
  /** The title and reason typed here that a suggestion on a proposal has no place for. One on the adopted text carries both. */
  const leftBehind = $derived(lowerTo === "suggest" ? [d.title?.trim() ?? "", d.reason.trim()].filter(Boolean) : []);
  /** The switch was tried, and this browser held other words there. */
  let blockedAs = $state<string | null>(null);
  const goAs = (mode: "idea" | "suggest") => {
    error = null;
    const was = keyOf(d);
    onSwitch(mode);
    const now = textDraft.get();
    blockedAs = now && keyOf(now) === was ? mode : null;
  };
  // They go on as suggested wording by themselves, since fewer people read that, unless something typed would be lost on the way.
  $effect(() => {
    const mode = lowerTo;
    if (mode && !leftBehind.length) untrack(() => blockedAs === null && goAs(mode));
  });
  const roleLine = $derived.by(() => {
    if (!lowered || reading === "waiting") return "";
    if (d.filingKey && !busy && (d.mode === "new" || d.mode === "amend")) return roleNow(role, "asked");
    if (lowerTo && blockedAs === lowerTo) return roleNow(role, "held");
    if (leftBehind.length) return roleNow(role, "only");
    return roleNow(role, !p || can?.suggest ? "suggest" : "closed", p?.id);
  });
  let discarding = $state(false);
  /** What these words can still be sent as, when not as what they were typed as. Pressed on purpose: a private suggestion never turns public by itself. */
  const other = $derived.by((): Other | null => {
    if (!p || (!beside && agree) || main || reading || unsettled || signedOut || isStale || busy) return null;
    if (can?.save) return "edit";
    if (d.mode !== "amend" && can?.amend) return "amend";
    if (d.mode === "suggest") return null;
    return can?.suggest ? "suggest" : null;
  });
  $effect(() => {
    held = unsettled;
  });
  // One sent without an answer, here or before a reload, is looked for on the record.
  $effect(() => {
    if (unsettled && reading !== "waiting" && !busy && !settling && !unread && !signedOut && $writeRecovery === null) void untrack(settle);
  });
  // A send with no answer stops being news once the record has been checked.
  $effect(() => {
    if ($writeRecovery === null) unconfirmed = false;
  });
  const problem = $derived(
    unconfirmed ? "The result could not be confirmed. Check the record before trying again." : related && stale ? null : error,
  );
  const off = $derived(
    busy ||
      signedOut ||
      isStale ||
      unsettled ||
      unchanged ||
      d.text === d.suggested ||
      newBlank ||
      problems.length > 0 ||
      ["pending", "uncertain"].includes($writeRecovery ?? ""),
  );
  // The Worker hashes the stored text of a proposal that is behind, not the one on screen. A send already tried is pressed again to settle it.
  const behind = $derived(main === "amend" && !unanswered && !!p?.behind);
  /** Whether `how` cannot be sent now. A suggestion or an amendment may ask for the adopted wording back. */
  const offFor = (how: How) =>
    off ||
    // One already sent once is pressed again only to learn what became of it.
    (!unanswered && !(how === "suggest" || how === "idea" ? mayComment : mayPropose)($session, set.id)) ||
    (how === "amend" && behind) ||
    (adoptedAgain && (how === "save" || how === "agree"));
  /** The one line on what the send does (SPEC §9). */
  const does = $derived(
    main === "suggest"
      ? `This goes to ${to} as suggested wording. #${p?.id} changes only if they accept it.`
      : main === "amend"
        ? "This is filed as an amendment for the committee to decide."
        : main === "save"
          ? `This changes #${p?.id} itself.`
          : "",
  );
  /** A title a person typed for `p` that still says what these words have changed. An automatic one is written again. */
  const titleStays = $derived(
    p && !beside && (main === "save" || agree) && !titleIsOurs(set, d, p)
      ? titleWarning(title, [{ before: d.writtenOn, after: typedText(d) }])
      : "",
  );
  const askReason = $derived(
    main !== null &&
      main !== "suggest" &&
      reasonHeading(set) !== null &&
      (beside || !p?.body.some((s) => s.heading === reasonHeading(set) && s.text.trim())),
  );

  /** The Why their own proposal already has. */
  const ownWhy = $derived(
    main === "save" && !beside ? (p?.body.find((s) => s.heading === reasonHeading(set) && s.text.trim())?.text.trim() ?? "") : "",
  );

  const whyLine = $derived(cutText(ownWhy.split("\n")[0]!, 80));

  /** A refused filing: its key is dropped unless an earlier try with it may have landed and cannot be ruled out. */
  async function settleKey(fresh: boolean, sent: TextDraft, patch: (p: Partial<TextDraft>) => void) {
    if (fresh) return patch({ filingKey: undefined });
    let landed;
    try {
      landed = await readFiling(set.id, sent.filingKey!, sent.owner);
    } catch {
      return;
    }
    patch({ filingKey: undefined });
    if (!landed) return;
    await refreshSnapshot().catch(() => {});
    error = `Your earlier try reached the record as #${landed.id}. Press ${again} again only to file these words as a second ${sent.mode === "amend" ? "amendment" : "proposal"}.`;
  }

  /** Whether what this draft names is on the record: a suggestion with these words is sent, any other id is spent. */
  async function settle() {
    if (!p || !d.filingKey) return;
    const [sent, number, done, whom] = [d, p.number, onSent, to];
    const key = keyOf(sent);
    const same = () => {
      const now = textDraft.get();
      return !!now && keyOf(now) === key && now.filingKey === sent.filingKey;
    };
    settling = true;
    unread = false;
    try {
      if (sent.mode === "amend") {
        const landed = await readFiling(set.id, sent.filingKey!, sent.owner);
        if (!same()) return;
        if (!landed) return void (notThere = sent.filingKey);
        onType({ filingKey: undefined });
        error = `Your earlier try reached the record as #${landed.id}.`;
        return;
      }
      const record = await loadPassages(set.id, { number }, same);
      if (!same()) return;
      if (!record) return void (unread = true);
      const found = record.suggestions.find((s) => s.suggestionId === sent.filingKey);
      if (!found) return void (notThere = sent.filingKey);
      // The Worker keeps whole lines, one sentence to a line.
      if (found.replacement === linesOfWording(sent.text).join("\n")) {
        forget(sent);
        return done("suggest", sent.target!.id, [], key, whom);
      }
      onType({ filingKey: undefined });
      error = `An earlier wording of this suggestion already reached ${to || "the record"}.${main ? ` Press ${again} only to send these words as well.` : ""}`;
    } catch {
      if (same()) unread = true;
    } finally {
      settling = false;
    }
  }

  /** Propose, unless someone filed on this sentence meanwhile. A try already sent is pressed again to settle it, not warned about. */
  async function press(how: How) {
    // Who could read the site as the button was pressed: whatever is read before the send must not change it unseen.
    const seen = $snapshot?.visibility;
    if (how !== "new" || d.filingKey) return send(how, seen);
    if (offFor(how) || checking) return;
    const [key, epoch] = [keyOf(d), sessionEpoch()];
    checking = true;
    // A failed read is no news: the send says what is wrong.
    await readPassively().catch(() => {});
    await tick();
    checking = false;
    // Nothing is sent for a card that is gone, or another draft or sign-in.
    const now = textDraft.get();
    if (!card?.isConnected || !now || keyOf(now) !== key || sessionEpoch() !== epoch) return;
    const read = snapshot.get()?.sets.find((x) => x.id === set.id);
    filed = read ? filedOnSince(read, d.doc, hunks(), known) : [];
    if (!filed.length) return send(how, seen);
  }

  async function send(how: How, seen = $snapshot?.visibility) {
    if (offFor(how)) return;
    filed = [];
    // What is filed as something new carries a key, so pressing again after a lost answer cannot file it twice.
    const keyed = how !== "save" && how !== "agree";
    const fresh = keyed && !d.filingKey;
    const draft = fresh ? { ...d, filingKey: crypto.randomUUID() } : d;
    const [competes, done, key, whom] = [beside && how !== "agree" ? [] : rivals, onSent, keyOf(draft), to];
    // The answer may come after another paragraph or document was opened: it changes only the draft that was sent.
    const patch = (change: Partial<TextDraft>) => {
      const now = textDraft.get();
      if (now && keyOf(now) === key) onType(change);
    };
    if (fresh) onType({ filingKey: draft.filingKey });
    // Every send has to be looked for again if its answer is lost.
    notThere = undefined;
    busy = true;
    error = null;
    related = false;
    unconfirmed = false;
    const sentOn = draft.target?.id;
    const sentRev = p?.revision;
    let id = how === "idea" ? draft.filingKey! : (p?.id ?? "");
    const epoch = sessionEpoch();
    try {
      const out = await saveWrite(filing(set, draft, how, p, seen), (data) => {
        if ((how === "new" || how === "amend") && typeof data["id"] === "string") id = data["id"];
        // One's own is not news in "Since your last visit".
        if (how === "amend" && p && typeof data["number"] === "number")
          void markOwnActivity(set.id, p.number, "amendments", data["number"]);
        if (how === "suggest" && p) void markOwnActivity(set.id, p.number, "suggestions", draft.filingKey!);
        forget(draft);
      });
      if (out.kind === "saved" || out.kind === "saved-refresh-failed") done(how, id, competes, key, whom);
      else if (out.kind === "uncertain") unconfirmed = true;
      else if (out.kind === "preflight-failed") {
        error = out.message;
        // Nothing was filed, so the key made for this try is dropped; one from an unanswered try is kept. So is one whose
        // sign-in changed on the way: that send may have landed.
        if (fresh && sessionEpoch() === epoch) patch({ filingKey: undefined });
      } else {
        const why = out.refusal.error;
        if (why === "stale-revision") await refreshSnapshot().catch(() => {});
        if (why === "forbidden") await loadSession().catch(() => {});
        const now = snapshot
          .get()
          ?.sets.find((s) => s.id === set.id)
          ?.proposals.find((x) => x.id === sentOn);
        // Only competing versions were related since this page last read: the words still fit, and go once more (SPEC §5).
        related = why === "stale-revision" && !!now && now.revision !== sentRev && stillWorded(now, draft.target!.revision);
        refusedStale = !related && ["stale-base", "stale-revision", "stale-suggestion"].includes(why);
        // Signed out has its own line below, with the way back in.
        if (out.refusal.error === "signed-out") session.set(null);
        // What the person is now, and what the words can go as, is said by `roleLine`.
        else if (why === "forbidden" && lowered) error = null;
        else if (out.refusal.error === "stale-suggestion") error = `#${sentOn} changed while you were typing. Your words are kept.`;
        else if (related) error = relatedMeanwhile(sentOn!);
        else if (how === "idea" && out.refusal.error === "conflict") {
          patch({ filingKey: undefined });
          error = "An earlier wording of this already reached the chair. Press Suggest only to send these words as well.";
        } else error = `${refusalText(out.refusal)}${out.refusal.problems?.length ? ` ${out.refusal.problems.join(" ")}` : ""}`;
        // The committee started considering it or an amendment to it, or it became a minority report, meanwhile: the page must know, to offer what can still be done with the words.
        if (["locked", "minority-report", "amendment-pending"].includes(out.refusal.error)) await refreshSnapshot().catch(() => {});
        if (how === "new" || how === "amend") await settleKey(fresh, draft, patch);
        // Refused at its first try, a suggestion or an idea is not on the record. A later refusal of a suggestion is settled above.
        else if (keyed && fresh) patch({ filingKey: undefined });
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      // Thrown before anything left: the key made for this try names nothing.
      if (fresh) patch({ filingKey: undefined });
    } finally {
      busy = false;
    }
  }
</script>

{#snippet agreeButton()}
  <button
    type="button"
    class="btn is-wrap"
    class:is-primary={!main || inMeeting}
    disabled={offFor("agree")}
    onclick={() => void send("agree")}
  >
    Record as agreed wording
  </button>
{/snippet}

{#snippet titleCount(title: string)}{#if title.length >= 100}<span class="meta">{title.length} of 120 characters</span>{/if}{/snippet}

{#snippet words(tokens: BlankPart[])}{#each tokens as t, i (i)}{#if "blank" in t}<span class="blank is-empty">
        {blankWords(t.blank, p?.blanks[t.blank])}
      </span>{:else}{t.text}{/if}{/each}{/snippet}

<section class="margin-card change-card" aria-label="Your change" bind:this={card}>
  {#if primary}<p class="meta">Nothing is sent until you press {primary} below.</p>{/if}
  {#if main === "amend" && can?.reopens}<p class="notice">#{p?.id} is decided. This asks the committee to reopen it.</p>{/if}
  {#if reading === "waiting"}<p class="meta" role="status">Checking who this goes to…</p>
  {:else if reading === "failed"}<p class="notice" role="alert">
      Couldn’t check who this goes to.
      <button type="button" class="btn is-plain" onclick={onRead}>Check again</button>
    </p>{/if}
  {#if rivals.length}<p class="notice">{beside ? "Recorded as agreed wording, this" : "This"} competes with {listed(rivals)}.</p>{/if}
  {#if main !== null && main !== "suggest"}
    {#if retitling}
      <div class="field">
        <label for="change-title">Title</label>
        <textarea
          id="change-title"
          class="is-title"
          rows="2"
          maxlength="120"
          value={d.title ?? title}
          readonly={busy}
          placeholder={title}
          onfocus={(e) => {
            const box = e.currentTarget;
            // After the click that brought the focus has put its caret down.
            if (titleIsOurs(set, d, beside ? undefined : p)) setTimeout(() => box === document.activeElement && box.select());
          }}
          onkeydown={noBreak}
          oninput={(e) => onType({ title: typedTitle(e.currentTarget) })}></textarea>
        {@render titleCount(d.title ?? title)}
      </div>
    {:else}
      <p class="title-line">
        <span>Title: {title || "none yet"}</span>
        <button
          type="button"
          class="btn is-plain"
          aria-label="Change title"
          onclick={() => {
            retitling = true;
            focusField("change-title");
          }}
        >
          Change
        </button>
      </p>
    {/if}
  {/if}
  {#if titleStays}<p class="notice" role="status">{titleStays}</p>{/if}
  {#if askReason}
    <div class="field">
      <label for="change-why">
        {beside ? "Why? (you can leave it empty)" : "Why? (the report needs it, but it can wait)"}
      </label>
      <textarea
        id="change-why"
        class="why"
        rows="2"
        maxlength={PROPOSAL_LIMITS.section}
        value={d.reason}
        readonly={busy}
        oninput={(e) => onType({ reason: visible(e.currentTarget) })}></textarea>
    </div>
  {:else if ownWhy && (rewhying || d.reason)}
    <div class="field">
      <label for="change-why">Why?</label>
      <textarea
        id="change-why"
        rows="3"
        value={d.reason || (whyCleared ? "" : ownWhy)}
        placeholder={ownWhy}
        maxlength={PROPOSAL_LIMITS.section}
        readonly={busy}
        oninput={(e) => {
          const text = visible(e.currentTarget);
          whyCleared = !text.trim();
          onType({ reason: whyCleared || text === ownWhy ? "" : text });
        }}></textarea>
      {#if d.reason}<p class="meta">This replaces the Why you have.</p>
      {:else if whyCleared}<p class="meta">Leaving this empty keeps the Why you have.</p>{/if}
    </div>
  {:else if ownWhy}
    <p class="title-line">
      <span>Why: {whyLine}{whyLine === ownWhy ? "" : "…"}</span>
      <button
        type="button"
        class="btn is-plain"
        aria-label="Change why"
        onclick={() => {
          rewhying = true;
          focusField("change-why");
        }}
      >
        Change
      </button>
    </p>
  {/if}
  {#if !unchanged}{#each changed as parts, n (n)}<p class="change-preview">
        {#each parts as part, i (i)}{#if part.change === "del"}<del>
              {@render words(part.tokens)}
            </del>{:else if part.change === "ins"}<ins>{@render words(part.tokens)}</ins>{:else}{@render words(part.tokens)}{/if}{/each}
      </p>{/each}{/if}
  {#if unchanged}<p class="meta">The wording is not changed yet.</p>
  {:else if adoptedAgain}<p class="meta">
      {beside
        ? "This is the adopted wording, so it cannot be recorded as agreed wording."
        : "This is the adopted wording. Withdraw the proposal instead."}
    </p>
  {:else if d.text.trim() === ""}<p class="notice">This strikes the whole paragraph.</p>{/if}
  {#if newBlank}<p class="notice">To add a blank, open the full editor.</p>{/if}
  {#each problems as problem (problem)}<p class="notice">Check the blank lines: {problem}.</p>{/each}
  {#if stale && !busy && !problem}<p class="notice" role="alert">
      {#if beside && d.target}#{d.target.id} changed while you were typing.{/if} The text this was written on has changed, so this cannot be sent.
      Copy your words: after a reload they are listed above the text.
    </p>{/if}
  {#if isStale && !busy && d.mode === "suggest" && d.target && p}<p>
      <a href={hashFor({ kind: "proposal", set: set.id, id: d.target.id })}>Open #{d.target.id}</a>
    </p>{/if}
  {#if roleLine}<div class="notice" role="alert">
      <p>{roleLine}</p>
      {#each leftBehind as words, i (i)}<blockquote>{words}</blockquote>{/each}
      {#if lowerTo && (leftBehind.length || blockedAs)}<button type="button" class="btn is-wrap" onclick={() => goAs(lowerTo)}>
          Send the wording as a suggestion instead
        </button>{/if}
    </div>{/if}
  {#if other && !lowered}
    <div class="notice" role="status">
      {#if other === "edit"}These words were typed beside #{p?.id}, which is yours to change.
      {:else if d.mode === "suggest"}#{p?.id} no longer takes suggestions. Your words are kept, and nothing was sent.
      {:else if other === "amend"}The wording of #{p?.id} can’t be changed now. Your words are kept.
      {:else}#{p?.id} is still being drafted, so these words can go to {to || "its author"} instead of the committee.{/if}
      <button
        type="button"
        class="btn is-plain is-wrap"
        onclick={() => {
          // What was refused was the other kind of send.
          error = null;
          onSwitch(other);
        }}
      >
        {other === "edit" ? `Change #${p?.id} instead` : other === "amend" ? "Propose as an amendment instead" : `Suggest to ${to} instead`}
      </button>
    </div>
  {:else if closed && !lowered && !unsettled && !isStale && !busy}<p class="notice">#{d.target?.id} can no longer be changed here.</p>{/if}
  {#if behind && !isStale && !busy && p}<p class="notice" role="status">
      <a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>#{p.id}</a> is on an earlier text. Its author, the chair or an admin must
      update it before it can be amended. Your words are kept, and are listed above the text to copy afterwards.
    </p>{/if}
  {#if problem}<p class="notice" role="alert">{problem}</p>{/if}
  {#if unread}<p class="notice" role="alert">
      Couldn’t check whether this was sent. Your words are kept.
      <button type="button" class="btn is-plain" onclick={() => (unread = false)}>Check again</button>
    </p>
  {:else if unanswered && unsettled && !problem}<p class="meta" role="status">Checking whether this was sent…</p>
  {:else if unanswered && main && !problem}<p class="meta">
      These words have been sent once already. Pressing {again} again cannot file them twice.
    </p>{/if}
  {#if signedOut && !busy && !$notOnList}<p class="notice" role="alert">
      You are signed out. Your words are kept: sign in again to send them.
      <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>Sign in</button>
    </p>{/if}
  {#if filed.length && main === "new"}<div class="notice" role="alert">
      <p>{listed(filed)} {filed.length === 1 ? "was" : "were"} filed on this sentence while you were typing.</p>
      <div class="toolbar">
        <button
          type="button"
          class="btn"
          disabled={offFor("new")}
          onclick={() => {
            filed.forEach((id) => known.add(id));
            void press("new");
          }}
        >
          Propose anyway
        </button>
        <a class="btn is-plain" href={hashFor({ kind: "proposal", set: set.id, id: filed[0]! })}>Read #{filed[0]}</a>
      </div>
    </div>{/if}
  {#if does}<p class="meta">{does}</p>{/if}
  {#if main === "suggest" && $snapshot?.visibility === "public" && !mayPropose($session, set.id)}<p class="meta">
      If someone else proposes it as an amendment, anyone can read it, with “Suggested by” and your name.
    </p>{/if}
  {#if discarding}<p role="alert" class="toolbar">
      Discard what you typed? It will not be kept.
      <button type="button" class="btn" disabled={busy} onclick={onDiscard}>Discard wording</button>
      <button
        type="button"
        class="btn is-plain"
        id="change-keep"
        onclick={() => {
          discarding = false;
          void tick().then(() => card?.closest(".draft-row")?.querySelector("textarea")?.focus());
        }}
      >
        Keep editing
      </button>
    </p>{/if}
  <div class="toolbar">
    {#if inMeeting && agree}{@render agreeButton()}{/if}
    {#if main}
      <button
        type="button"
        class="btn is-wrap"
        class:is-primary={!(inMeeting && agree)}
        disabled={offFor(main)}
        aria-busy={busy || checking}
        onclick={() => void press(main)}
      >
        {main === "save" ? "Save" : again}
      </button>
    {/if}
    {#if agree && !inMeeting}{@render agreeButton()}{/if}
    <button
      type="button"
      class="btn is-plain"
      disabled={busy || discarding}
      onclick={() => {
        if (!isDirty(d)) return onDiscard();
        discarding = true;
        focusField("change-keep");
      }}
    >
      Discard
    </button>
    {#if d.mode === "suggest" ? agree : d.mode !== "idea" && !other}
      <button type="button" class="btn is-plain is-wrap" disabled={busy || signedOut || isStale || unsettled} onclick={onFull}>
        {d.mode === "suggest" ? "Record agreed wording in the full editor" : "Open in the full editor"}
      </button>
    {/if}
  </div>
  {#if main === "idea"}
    <p class="meta">The chair sees this under Waiting for you and can file it as a proposal{redacted ? "" : ", crediting you"}.</p>
  {:else if !d.target}
    <p class="meta">{readersLine($snapshot?.visibility)} {withdrawLine($snapshot?.visibility)}</p>
  {:else if main === "suggest"}
    <p class="meta">Only people on the committee will see this.</p>
  {:else if main === "amend"}
    <p class="meta">{readersLine($snapshot?.visibility)}</p>
  {/if}
  {#if d.target && agree}
    <p class="meta">
      {main ? "Record as agreed wording" : "This"} replaces the wording of #{p?.id} and records that the committee agreed it.
      {#if d.mode === "amend" && (d.title?.trim() || d.reason.trim())}Your title and reason are not used.{/if}
    </p>
  {/if}
  {#if isDirty(d)}<p class="meta">Kept on this device until you send or discard it.</p>{/if}
</section>

<style>
  /* The reason grows with its words, paragraphs included. */
  .why {
    field-sizing: content;
    max-height: 30dvh;
  }
</style>

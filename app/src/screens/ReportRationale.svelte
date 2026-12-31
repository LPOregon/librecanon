<script lang="ts">
  // The report explanation of a standing recommendation (SPEC §5 Rationales after passage). Everyone sees the text the Report uses and,
  // when it was accepted after the vote, who accepted it. Committee members also see what has been proposed, can propose text, and the
  // chair can accept one as written or decline it. The voted wording never changes here; a change of substance goes through the decision path.
  import { tick } from "svelte";
  import Markdown from "../Markdown.svelte";
  import {
    acceptRationale,
    declineRationale,
    loadRationales,
    refusalText,
    saveWrite,
    submitRationale,
    type WriteRequest,
  } from "../../core/client";
  import { fmtDateTime, fmtLocalDate } from "../../core/format";
  import { appliedRationales, reasonsBeforeChange, reportBody } from "../../core/report";
  import { mayComment, session } from "../../core/session";
  import type { RationaleRecord, RationaleState, RationaleView, SetSnapshot, SnapProposal } from "../../core/snapshot";
  import { refreshSnapshot, snapshot, writeRecovery } from "../../core/state";
  import { watchPassage } from "../../core/passageUpdates";
  import { boxText, changedUnder, mayStillHold, nothingToSend, ownWaiting } from "./rationaleBox";

  /** `toast`: the page's one toast, for a finished write (DESIGN §8); a failure stays here as a notice. `land`: opened from the Reports
   *  publication blocker, so the heading takes focus when the section first appears (it waits on the committee read). `isAuthor`: the
   *  page's own reading of who filed this (names repeat and a redacted instance hides them); only the chair and the author are offered the box. */
  let {
    set,
    proposal,
    toast,
    land = false,
    isAuthor,
  }: { set: SetSnapshot; proposal: SnapProposal; toast: (text: string) => void; land?: boolean; isAuthor: boolean } = $props();
  let landed = false;
  const redacted = $derived($snapshot?.visibility === "redacted");
  /** The section can appear well after the page (it waits on the committee read): never take focus from someone already working. */
  const userMoved = () => {
    const a = document.activeElement;
    return !!a && a !== document.body && a.id !== "content";
  };

  const WHERE = "The chair sees it under Waiting for you, and again when publishing.";
  const STATE: Record<RationaleState, string> = {
    pending: "Waiting for the chair",
    accepted: "In the Report",
    declined: "Declined",
    superseded: "No longer in the Report: replaced, or the decision changed",
    stale: "Out of date: the decision or the accepted text changed since it was written",
  };

  /** A declined text says who and when, as an accepted one does. */
  const declinedBy = (r: RationaleRecord) => `Declined by ${r.declinedBy} · ${fmtLocalDate(r.declinedAt ?? "")}`;

  let view = $state.raw<RationaleView | null>(null);
  let readFailed = $state(false);
  /** Only what someone has typed: a box left alone follows what the Report prints. */
  let drafts = $state<Record<string, string | undefined>>({});
  let busy = $state(false);
  let message = $state<string | null>(null);
  const blocked = $derived($writeRecovery !== null);

  const setId = $derived(set.id);
  const number = $derived(proposal.number);
  const topLevel = $derived(proposal.parentId === undefined);
  let issued = 0;
  /** `alive`: false once the screen or the session it was started for has gone, so a late answer never restores private text. */
  const read = async (alive: () => boolean = () => true) => {
    const seq = ++issued;
    const who = session.get();
    try {
      const next = await loadRationales(setId, number);
      if (seq !== issued || !alive() || session.get() !== who) return;
      readFailed = false;
      if (!next || (view && next.dataVersion < view.dataVersion)) {
        if (!next) view = null;
        return;
      }
      view = next;
    } catch (e) {
      if (seq === issued && alive()) readFailed = true;
      throw e;
    }
  };
  $effect(() => {
    const who = $session;
    // Runs again whenever the page hands in a new proposal (every snapshot read), the set, number or session changes.
    void [setId, number, proposal];
    issued++; // a read still in flight belongs to the record or session before this one
    readFailed = false;
    if (!topLevel || !mayComment(who, setId)) {
      view = null;
      return;
    }
    let mounted = true;
    void read(() => mounted).catch(() => {});
    // Others' submissions change nothing in the snapshot: check for them the way the passage discussion does (SPEC §9).
    const stop = watchPassage((alive) => read(() => mounted && alive()));
    return () => {
      mounted = false;
      stop();
    };
  });

  const applied = $derived(appliedRationales(set, proposal));
  const body = $derived(reportBody(set, proposal));
  const headings = $derived(view?.decision ? view.headings : applied.map((r) => r.heading));
  const textFor = (heading: string) => body.find((s) => s.heading === heading)?.text.trim() ?? "";
  const required = (heading: string) => set.config.template.some((t) => t.heading === heading && t.required);
  /** What the Report printed when each draft was begun: sent without a word, it could replace a text its writer never saw. */
  let began = $state<Record<string, string | undefined>>({});
  const own = (heading: string) => ownWaiting(view?.rationales ?? [], heading, $session?.name);
  /** The box opens on what the Report prints now: text sent from it replaces that, so a note is typed after the reason, not over it. */
  const boxed = (heading: string) => boxText(drafts[heading], own(heading), textFor(heading));
  const listed = $derived(reasonsBeforeChange(set).some((p) => p.id === proposal.id));
  const stillHolds = (heading: string) => mayStillHold(view?.canAccept, own(heading), listed);
  const unsendable = (heading: string) => nothingToSend(boxed(heading), own(heading), textFor(heading), stillHolds(heading));
  /** Why the button is on though the box holds what prints. */
  const unchanged = (heading: string) =>
    stillHolds(heading) && !unsendable(heading) && boxed(heading).trim() === textFor(heading)
      ? "Unchanged, it says the reason still holds after the wording changed."
      : undefined;
  function type(heading: string, text: string) {
    if (drafts[heading] === undefined) began = { ...began, [heading]: textFor(heading) };
    drafts = { ...drafts, [heading]: text };
  }
  const byHeading = (heading: string): RationaleRecord[] => (view?.rationales ?? []).filter((r) => r.heading === heading).reverse();
  const elsewhere = $derived((view?.rationales ?? []).filter((r) => !headings.includes(r.heading)).reverse());

  const heads = $state<Record<string, HTMLElement>>({});
  /** A send or an acceptance greys or removes its button and the browser drops the focus: it goes to the heading above. */
  async function holdFocus(heading: string, sent: Promise<void>) {
    await sent;
    await tick();
    const at = document.activeElement;
    if (!at || at === document.body || at.matches(":disabled")) heads[heading]?.focus();
  }
  async function write(request: WriteRequest, done: string, onConfirmed?: () => void) {
    message = null;
    busy = true;
    try {
      const out = await saveWrite(request, onConfirmed, () => read());
      if (out.kind === "saved") toast(done);
      else if (out.kind === "saved-refresh-failed") message = `${done} The page could not refresh; reload to see it.`;
      else if (out.kind === "uncertain") message = "The result could not be confirmed. Check the record before trying again.";
      else if (out.kind === "preflight-failed") message = out.message;
      else {
        message = refusalText(out.refusal);
        // Someone changed the record first: show the comparison as it stands now. The draft is kept for a fresh, deliberate send.
        if (["stale-rationale", "already-accepted"].includes(out.refusal.error)) await refreshSnapshot().catch(() => {});
        await read().catch(() => {});
      }
    } finally {
      busy = false;
    }
  }
  const submit = (heading: string) => {
    const v = view;
    const text = boxed(heading);
    if (!v || unsendable(heading)) return;
    // It replaces the acceptance on this screen, not one the committee read has and the page has yet to draw: that one is refused.
    const seen = { ...v, current: { ...v.current, [heading]: applied.find((r) => r.heading === heading)?.id ?? "0" } };
    void holdFocus(
      heading,
      write(
        (post) => submitRationale(setId, number, seen, heading, text, post),
        "Sent to the committee.",
        () => (drafts = { ...drafts, [heading]: undefined }),
      ),
    );
  };
  const accept = (r: RationaleRecord) =>
    void holdFocus(
      r.heading,
      write((post) => acceptRationale(setId, number, r, post), "Accepted for the Report."),
    );
  const decline = (r: RationaleRecord) =>
    void holdFocus(
      r.heading,
      write((post) => declineRationale(setId, number, r, post), "Declined."),
    );
</script>

{#if topLevel && (headings.length > 0 || elsewhere.length > 0)}
  <section aria-labelledby="proposal-explanation">
    <h2
      id="proposal-explanation"
      tabindex="-1"
      {@attach (el) => {
        if (!land || landed) return;
        landed = true;
        if (!userMoved()) {
          el.focus({ preventScroll: true });
          el.scrollIntoView({ block: "start" });
        }
      }}
    >
      Report explanation
    </h2>
    {#each headings as heading (heading)}
      {@const used = applied.find((r) => r.heading === heading)}
      {@const mine = byHeading(heading)}
      <h3 tabindex="-1" bind:this={heads[heading]}>{heading}</h3>
      {#if used}<p class="meta">Accepted after the vote by {used.acceptedBy} · {fmtLocalDate(used.acceptedAt)}</p>{/if}
      {#if used}
        <div class="argument"><Markdown text={used.text} /></div>
      {:else if !textFor(heading)}
        <p class="meta">Blank in the voted wording.{required(heading) ? " The Report cannot be published while it is blank." : ""}</p>
      {:else}
        <p class="meta">As voted: see {heading} above.</p>
      {/if}
      {#if mine.length > 0}
        <ol class="rows no-print" aria-label={`Proposed text for ${heading}`}>
          {#each mine as r (r.id)}
            <li>
              <article class="comment">
                <header>
                  <span class="name">{r.submittedBy}</span>
                  <time datetime={r.submittedAt} title={fmtDateTime(r.submittedAt)}>{fmtLocalDate(r.submittedAt)}</time>
                </header>
                <Markdown text={r.text} />
                <p class="meta" title={r.state === "pending" ? WHERE : undefined}>
                  {#if r.state === "declined"}
                    {declinedBy(r)}
                  {:else}
                    {STATE[r.state]}{view?.canAccept || r.state === "stale" ? ` · for revision ${r.revision}` : ""}{r.acceptedBy
                      ? ` · accepted by ${r.acceptedBy}`
                      : ""}{r.acceptedAt ? ` · ${fmtLocalDate(r.acceptedAt)}` : ""}
                  {/if}
                </p>
                {#if view?.canAccept && r.state === "pending"}
                  <div class="toolbar">
                    <button type="button" class="btn" disabled={busy || blocked} onclick={() => accept(r)}>
                      Use in the Report in place of {heading}<span class="visually-hidden"> (from {r.submittedBy})</span>
                    </button>
                    <button
                      type="button"
                      class="btn is-plain"
                      title="Not for the Report. Its writer is told."
                      disabled={busy || blocked}
                      onclick={() => decline(r)}
                    >
                      Decline<span class="visually-hidden"> (from {r.submittedBy})</span>
                    </button>
                  </div>
                {/if}
              </article>
            </li>
          {/each}
        </ol>
      {/if}
      {#if view?.canSubmit && (view.canAccept || isAuthor)}
        <label class="field no-print">
          Report text for {heading}{textFor(heading) ? " (replaces the text above in the Report)" : ""}
          <textarea rows={6} maxlength="10000" value={boxed(heading)} oninput={(e) => type(heading, e.currentTarget.value)}></textarea>
          <span class="help">
            {view?.canAccept
              ? "Once sent, it is listed above with your name, and you can use it in the Report."
              : "The committee sees it with your name. The chair accepts one as written."} To change the voted wording, amend or undo the decision
            on the proposal instead. {#if redacted}
              The Report hides names on this site, but a name or email address you type here stays visible.{/if}
          </span>
        </label>
        {#if changedUnder(drafts[heading], began[heading], textFor(heading))}
          <p class="meta no-print" role="status">The text above changed while you were typing.</p>
        {/if}
        <button
          type="button"
          class="btn no-print"
          disabled={busy || blocked || unsendable(heading)}
          title={unchanged(heading)}
          onclick={() => submit(heading)}
        >
          {view?.canAccept ? "Add to the list" : "Send to the committee"}<span class="visually-hidden"> ({heading})</span>
        </button>
      {/if}
    {/each}
    {#if elsewhere.length > 0}
      <h3 class="no-print">Earlier proposed text</h3>
      <ol class="rows no-print" aria-label="Earlier proposed text">
        {#each elsewhere as r (r.id)}
          <li>
            <article class="comment">
              <header>
                <span class="name">{r.submittedBy}</span>
                <time datetime={r.submittedAt} title={fmtDateTime(r.submittedAt)}>{fmtLocalDate(r.submittedAt)}</time>
              </header>
              <Markdown text={r.text} />
              <p class="meta" title={r.state === "pending" ? WHERE : undefined}>
                {r.heading} · {r.state === "declined" ? declinedBy(r) : STATE[r.state]}
              </p>
            </article>
          </li>
        {/each}
      </ol>
    {/if}
    {#if readFailed}<p class="notice no-print">
        Couldn’t load the committee’s proposed text. <button type="button" class="btn is-plain" onclick={() => void read().catch(() => {})}>
          Try again
        </button>
      </p>{/if}
    {#if message}<p class="notice no-print" role="alert">{message}</p>{/if}
  </section>
{/if}
